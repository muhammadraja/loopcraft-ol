import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CLI = path.join(ROOT, "runtime", "cli.mjs");

test("LOO-108 Deploy Advisor TC-1..TC-5: stack detection, target negotiation, secret-free env keys, CLI & MCP", async () => {
  const { generateDeployPlan } = await import(`../runtime/deploy_advisor.mjs?t=${Date.now()}`);
  const { MCP_TOOLS, handleMcpMessage } = await import(`../runtime/mcp_server.mjs?t=${Date.now()}`);

  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "lc-deploy-"));
  try {
    // TC-1: Next.js + Vercel signatures
    const nextRepo = path.join(sandbox, "next-app");
    fs.mkdirSync(nextRepo, { recursive: true });
    fs.writeFileSync(path.join(nextRepo, "package.json"), JSON.stringify({
      name: "next-app",
      dependencies: { next: "15.0.0", react: "19.0.0" }
    }), "utf8");
    fs.writeFileSync(path.join(nextRepo, "vercel.json"), JSON.stringify({ framework: "nextjs" }), "utf8");
    fs.writeFileSync(path.join(nextRepo, ".env.example"), "NEXT_PUBLIC_APP_URL=\nDATABASE_URL=\n", "utf8");

    const nextPlan = generateDeployPlan({ repoDir: nextRepo, target: "auto", enclave: "next-enc" });
    assert.equal(nextPlan.recommended_target, "vercel");
    assert.ok(nextPlan.detected_stacks.includes("node"));
    assert.ok(nextPlan.detected_stacks.includes("next"));
    assert.ok(nextPlan.infra_files.includes("vercel.json"));
    assert.ok(nextPlan.required_env_vars.includes("DATABASE_URL"));

    // TC-2: Django + Docker + Fly.io signatures
    const djRepo = path.join(sandbox, "django-app");
    fs.mkdirSync(djRepo, { recursive: true });
    fs.writeFileSync(path.join(djRepo, "manage.py"), "import django\n", "utf8");
    fs.writeFileSync(path.join(djRepo, "requirements.txt"), "Django>=5.0\ngunicorn\n", "utf8");
    fs.writeFileSync(path.join(djRepo, "Dockerfile"), "FROM python:3.12-slim\n", "utf8");
    fs.writeFileSync(path.join(djRepo, "fly.toml"), "app = 'dj-app'\n", "utf8");

    const djPlan = generateDeployPlan({ repoDir: djRepo, target: "auto", enclave: "dj-enc" });
    assert.equal(djPlan.recommended_target, "fly");
    assert.ok(djPlan.detected_stacks.includes("django"));
    assert.ok(djPlan.checklist.some(item => /migrate|collectstatic|ALLOWED_HOSTS/i.test(item)));
    assert.ok(djPlan.required_env_vars.includes("DATABASE_URL"));

    // TC-3: Empty repo + explicit vps target override
    const emptyRepo = path.join(sandbox, "empty-app");
    fs.mkdirSync(emptyRepo, { recursive: true });
    const emptyPlan = generateDeployPlan({ repoDir: emptyRepo, target: "vps", enclave: "empty-enc" });
    assert.equal(emptyPlan.recommended_target, "vps");
    assert.ok(emptyPlan.missing_files.length >= 1);
    assert.ok(emptyPlan.checklist.length >= 1);

    // TC-4: Never leak secret values from .env files
    const secretVal = "sk" + "_live_" + "secret123456";
    fs.writeFileSync(path.join(emptyRepo, ".env"), `API_KEY=${secretVal}\nSTRIPE_SECRET=${secretVal}\n`, "utf8");
    const envPlan = generateDeployPlan({ repoDir: emptyRepo, target: "docker", enclave: "empty-enc" });
    const serialized = JSON.stringify(envPlan);
    assert.equal(serialized.includes(secretVal), false);
    assert.ok(envPlan.required_env_vars.includes("API_KEY"));
    assert.ok(envPlan.required_env_vars.includes("STRIPE_SECRET"));

    // TC-5: CLI `loopcraft deploy plan --json` + MCP `loopcraft_deploy_plan`
    const cliRes = spawnSync("node", [CLI, "deploy", "plan", "--repo", nextRepo, "--target", "auto", "--json"], {
      cwd: ROOT,
      encoding: "utf8"
    });
    assert.equal(cliRes.status, 0, cliRes.stderr);
    const cliJson = JSON.parse(cliRes.stdout);
    assert.equal(cliJson.recommended_target, "vercel");

    assert.equal(MCP_TOOLS.length, 14);
    assert.ok(MCP_TOOLS.some(t => t.name === "loopcraft_deploy_plan"));
    const mcpReply = await handleMcpMessage({
      jsonrpc: "2.0",
      id: 99,
      method: "tools/call",
      params: { name: "loopcraft_deploy_plan", arguments: { repo_dir: djRepo, target: "auto" } }
    }, { cwd: ROOT });
    const mcpData = JSON.parse(mcpReply.result.content[0].text);
    assert.equal(mcpData.recommended_target, "fly");
  } finally {
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
});
