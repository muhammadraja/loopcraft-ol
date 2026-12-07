/**
 * LoopCraft OL — Software House Release-Time Deployment Advisor
 * Purely advisory, read-only repo inspection: detects stack & infra signatures,
 * extracts env var key names only (never values), and negotiates deployment targets.
 */

import fs from "node:fs";
import path from "node:path";
import {
  canonicalPath,
  readJsonSafe,
  redactSecrets,
  resolveEnclaveWorkspace,
  scanStackSignals
} from "./store.mjs";

export const DEPLOY_TARGETS = ["fly", "docker", "vercel", "vps"];

const INFRA_CANDIDATES = [
  "Dockerfile",
  "docker-compose.yml",
  "docker-compose.yaml",
  "fly.toml",
  "vercel.json",
  "render.yaml",
  ".github/workflows"
];

function extractEnvKeysFromFile(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const keys = [];
  const raw = fs.readFileSync(filePath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim().replace(/^export\s+/, "");
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && !keys.includes(key)) {
      keys.push(key);
    }
  }
  return keys;
}

export function generateDeployPlan({ enclave = "default", repoDir = "", target = "auto" } = {}) {
  const ws = resolveEnclaveWorkspace(enclave, repoDir || process.cwd());
  const baseRepo = canonicalPath(repoDir || ws.workspace_path || process.cwd());
  const scan = scanStackSignals(baseRepo);

  const stacks = new Set(scan.signals || []);
  const pkg = readJsonSafe(path.join(baseRepo, "package.json"), null);
  if (pkg) {
    stacks.add("node");
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    if (deps.next) stacks.add("next");
    if (deps.express || deps.fastify || deps.hono) stacks.add("express");
    if (deps.react) stacks.add("react");
  }

  const reqTxtPath = path.join(baseRepo, "requirements.txt");
  const pyProjPath = path.join(baseRepo, "pyproject.toml");
  const pyManifest = [
    fs.existsSync(reqTxtPath) ? fs.readFileSync(reqTxtPath, "utf8") : "",
    fs.existsSync(pyProjPath) ? fs.readFileSync(pyProjPath, "utf8") : ""
  ].join("\n").toLowerCase();
  if (pyManifest.includes("django") || fs.existsSync(path.join(baseRepo, "manage.py"))) stacks.add("django");
  if (pyManifest.includes("fastapi") || pyManifest.includes("uvicorn")) stacks.add("fastapi");
  if (fs.existsSync(path.join(baseRepo, "index.html")) && !stacks.has("node") && !stacks.has("python")) {
    stacks.add("static");
  }

  const infraFiles = INFRA_CANDIDATES.filter(rel => fs.existsSync(path.join(baseRepo, rel)));
  const hasDocker = infraFiles.includes("Dockerfile") || infraFiles.includes("docker-compose.yml") || infraFiles.includes("docker-compose.yaml");

  const envKeys = new Set();
  for (const envName of [".env.example", ".env.sample", ".env.local.example", ".env"]) {
    for (const k of extractEnvKeysFromFile(path.join(baseRepo, envName))) {
      envKeys.add(k);
    }
  }
  if (stacks.has("django")) {
    envKeys.add("DATABASE_URL");
    envKeys.add("DJANGO_SECRET_KEY");
    envKeys.add("ALLOWED_HOSTS");
  } else if (stacks.has("postgres")) {
    envKeys.add("DATABASE_URL");
  }
  if (stacks.has("node") || stacks.has("fastapi") || stacks.has("go")) {
    envKeys.add("PORT");
  }

  const requestedTarget = String(target || "auto").trim().toLowerCase();
  if (requestedTarget !== "auto" && !DEPLOY_TARGETS.includes(requestedTarget)) {
    throw new Error(`Unsupported deploy target '${target}'. Supported: auto, ${DEPLOY_TARGETS.join(", ")}.`);
  }

  const scored = [
    {
      target: "vercel",
      score: (infraFiles.includes("vercel.json") ? 50 : 0) + (stacks.has("next") ? 35 : 0) + (stacks.has("static") || stacks.has("frontend") ? 15 : 0) - (stacks.has("django") ? 30 : 0),
      tradeoffs: "Zero-config edge/SSR for Next.js & static frontends; limited for long-lived stateful workers or Django monoliths.",
      missing: infraFiles.includes("vercel.json") ? [] : ["vercel.json"]
    },
    {
      target: "fly",
      score: (infraFiles.includes("fly.toml") ? 55 : 0) + (hasDocker ? 25 : 0) + (stacks.has("django") || stacks.has("fastapi") || stacks.has("express") || stacks.has("go") ? 20 : 0),
      tradeoffs: "Global micro-VM containers with persistent volumes & Postgres; requires Dockerfile or buildpack.",
      missing: [
        ...(infraFiles.includes("fly.toml") ? [] : ["fly.toml"]),
        ...(hasDocker ? [] : ["Dockerfile"])
      ]
    },
    {
      target: "docker",
      score: (hasDocker ? 45 : 10) + (infraFiles.includes("docker-compose.yml") || infraFiles.includes("docker-compose.yaml") ? 20 : 0) + (stacks.has("postgres") ? 10 : 0),
      tradeoffs: "Portable OCI container build runnable on any cloud (ECS, Cloud Run, Railway, Render) with reproducible runtime.",
      missing: hasDocker ? [] : ["Dockerfile"]
    },
    {
      target: "vps",
      score: 15 + (stacks.has("static") ? 10 : 0),
      tradeoffs: "Full control & predictable flat cost on self-hosted Linux + reverse proxy (Caddy/Nginx); higher ops ownership.",
      missing: [
        ...(hasDocker ? [] : ["Dockerfile"]),
        ...(infraFiles.includes(".github/workflows") ? [] : [".github/workflows"])
      ]
    }
  ].sort((a, b) => b.score - a.score);

  const chosen = requestedTarget === "auto"
    ? scored[0]
    : scored.find(o => o.target === requestedTarget) || scored[0];

  const checklist = [
    "Run full test suite & /Users/teeraja/.loopcraft/ol/runtime/verify.sh (0 new CVEs, 0 leaked secrets).",
    `Confirm required environment keys (${[...envKeys].join(", ") || "none detected"}) are set in target host secret manager.`
  ];
  if (stacks.has("django")) {
    checklist.push("Verify Django release steps: python manage.py migrate --check, collectstatic --noinput, and ALLOWED_HOSTS.");
  }
  if (stacks.has("next")) {
    checklist.push("Verify Next.js production build (npm run build) and NEXT_PUBLIC_* client env vars.");
  }
  if (!hasDocker && (chosen.target === "fly" || chosen.target === "docker")) {
    checklist.push("Add a multi-stage Dockerfile with non-root user and healthcheck endpoint.");
  }
  if (!infraFiles.includes(".github/workflows")) {
    checklist.push("Add CI release workflow under .github/workflows/ before enabling automated deploys.");
  }

  return {
    ok: true,
    advisory_only: true,
    enclave: enclave || "default",
    repo_dir: baseRepo,
    detected_stacks: [...stacks],
    infra_files: infraFiles,
    recommended_target: chosen.target,
    ranked_options: scored.map(o => ({
      target: o.target,
      score: o.score,
      tradeoffs: o.tradeoffs,
      missing_files: o.missing
    })),
    required_env_vars: [...envKeys],
    missing_files: chosen.missing,
    checklist: checklist.map(c => redactSecrets(c))
  };
}
