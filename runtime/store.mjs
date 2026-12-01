/**
 * LoopCraft Orchestration Layer (LoopCraft OL) v6.0.0 — Core State, Workspace, Persona, Skill Matrix & Kanban Store
 * Separates OS defaults (~/.loopcraft/*.json) from User State (~/.loopcraft/user/*).
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const PKG_ROOT = path.resolve(__dirname, "..");

export function getHome() {
  return process.env.HOME || os.homedir();
}
export function getLcHome() {
  return path.join(getHome(), ".loopcraft");
}
export function getUserHome() {
  return path.join(getLcHome(), "user");
}
export function getSkillTargetRoots() {
  const h = getHome();
  return [
    path.join(h, ".agents", "skills"),
    path.join(h, ".gemini", "config", "skills"),
    path.join(h, ".claude", "skills"),
    path.join(h, ".codex", "skills")
  ];
}

export const HOME = os.homedir();
export const LC_HOME = path.join(HOME, ".loopcraft");
export const USER_HOME = path.join(LC_HOME, "user");

export const LIFECYCLE_STAGES = ["backlog", "ready", "active", "gate", "done"];

export const DEFAULT_BOARD_COLUMNS = [
  { id: "backlog", title: "Backlog", stage: "backlog", wip_limit: 0 },
  { id: "ready-for-dev", title: "Ready for Development", stage: "ready", wip_limit: 5 },
  { id: "in-progress", title: "In Progress", stage: "active", wip_limit: 3 },
  { id: "in-review", title: "In Review", stage: "gate", wip_limit: 4 },
  { id: "complete", title: "Complete", stage: "done", wip_limit: 0 }
];

export const SKILL_TARGET_ROOTS = getSkillTargetRoots();

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

export function readJsonSafe(filePath, fallback) {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

export function writeJson(filePath, obj) {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, JSON.stringify(obj, null, 2) + "\n", "utf8");
}

export function canonicalPath(p) {
  const raw = String(p || "").trim();
  if (!raw) return "";
  const home = getHome();
  const expanded = raw === "~"
    ? home
    : (raw.startsWith("~/") || raw.startsWith("~\\") ? path.join(home, raw.slice(2)) : raw);
  const abs = path.resolve(expanded);
  try {
    return fs.realpathSync(abs);
  } catch {
    return abs;
  }
}

export function hasBin(bin) {
  const res = spawnSync(process.platform === "win32" ? "where" : "which", [bin], { stdio: "ignore" });
  return res.status === 0;
}

export function findInstalledSkillDirs() {
  const names = new Set();
  for (const root of [path.join(getLcHome(), "skills"), ...getSkillTargetRoots()]) {
    if (!fs.existsSync(root)) continue;
    try {
      for (const e of fs.readdirSync(root, { withFileTypes: true })) {
        if (e.isDirectory() || e.isSymbolicLink()) names.add(e.name);
      }
    } catch {}
  }
  return names;
}

// ── Automatic Migration From Legacy ~/.loopcraft/workspaces.json & enclaves ──
export function migrateLegacyUserState() {
  const lcHome = getLcHome();
  const userHome = getUserHome();
  ensureDir(userHome);
  const legacyWs = path.join(lcHome, "workspaces.json");
  const userWs = path.join(userHome, "workspaces.json");
  if (fs.existsSync(legacyWs) && !fs.existsSync(userWs)) {
    fs.copyFileSync(legacyWs, userWs);
  }
  const legacyEnc = path.join(lcHome, "enclaves");
  const userEnc = path.join(userHome, "enclaves");
  if (fs.existsSync(legacyEnc) && !fs.existsSync(userEnc)) {
    fs.cpSync(legacyEnc, userEnc, { recursive: true });
  }
}

export function getCatalog(name) {
  const localPath = path.join(getLcHome(), `${name}.json`);
  const pkgPath = path.join(PKG_ROOT, "defaults", `${name}.json`);
  const pkg = readJsonSafe(pkgPath, {});
  const local = readJsonSafe(localPath, null);
  if (!local) return pkg;

  if (name === "skills") {
    const defMap = new Map((pkg.skills || []).map(s => [s.id, s]));
    const mergedSkills = [];
    const seen = new Set();

    for (const sk of local.skills || []) {
      if (!sk?.id) continue;
      seen.add(sk.id);
      const def = defMap.get(sk.id);
      if (!def) {
        mergedSkills.push(sk);
        continue;
      }
      const merged = {
        ...def,
        ...sk,
        name: sk.name || def.name,
        tier: sk.tier || def.tier,
        bundled: sk.bundled ?? def.bundled,
        presets: Array.isArray(sk.presets) ? sk.presets : (def.presets || []),
        detect_signals: Array.isArray(sk.detect_signals) ? sk.detect_signals : (def.detect_signals || [])
      };
      if (def.install && typeof sk.install === "string" && sk.install.startsWith("npx skills add") && (!sk.install.includes(" -g") || !sk.install.includes(" -y"))) {
        merged.install = def.install;
      }
      mergedSkills.push(merged);
    }

    for (const def of pkg.skills || []) {
      if (!seen.has(def.id)) mergedSkills.push(def);
    }

    return {
      ...pkg,
      ...local,
      skills: mergedSkills
    };
  }

  return local;
}

// ── Multi-Role Persona Management (~/.loopcraft/user/persona.json) ───────────
export function loadPersonas() {
  migrateLegacyUserState();
  const pFile = path.join(getUserHome(), "persona.json");
  const existing = readJsonSafe(pFile, null);
  if (existing && Array.isArray(existing.roles) && existing.roles.length > 0) {
    return existing;
  }
  return {
    version: "6.0",
    active_role_id: "default-fullstack",
    roles: [
      {
        id: "default-fullstack",
        title: "Full-Stack Developer",
        archetype: "fullstack",
        work_mode: "dayjob",
        default_profile: "governed",
        note: "Pragmatic full-stack delivery with clean tests, minimal diffs, and safe team repo hygiene.",
        preferred_skills: ["graphify", "ponytail", "archify"]
      }
    ]
  };
}

export function savePersonas(data) {
  migrateLegacyUserState();
  writeJson(path.join(getUserHome(), "persona.json"), data);
  return data;
}

export function getActivePersona() {
  const data = loadPersonas();
  const active = data.roles.find(r => r.id === data.active_role_id) || data.roles[0];
  return { ...data, active };
}

function slugifyRoleId(str) {
  return String(str || "role")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "role";
}

export function upsertRole({
  id,
  title,
  archetype = "fullstack",
  work_mode = "dayjob",
  default_profile,
  note = "",
  preferred_skills,
  focus_areas,
  governance_hint,
  subagent_framing
}) {
  const data = loadPersonas();
  const archetypes = getCatalog("personas").archetypes || [];
  const archObj = archetypes.find(a => a.id === archetype) || archetypes[0] || { label: "Full-Stack Developer", default_skills: ["graphify", "ponytail", "archify"] };
  const defaultArchTitle = archObj.label.replace(/\s*\(.*\)$/, "").trim();
  const computedTitle = String(title || defaultArchTitle).trim();
  const profile = default_profile || (work_mode === "solo" ? "autonomous" : "governed");

  let existingIdx = id ? data.roles.findIndex(r => r.id === id) : -1;
  if (existingIdx < 0 && !id) {
    existingIdx = data.roles.findIndex(
      r => String(r.title || "").trim().toLowerCase() === computedTitle.toLowerCase()
        && r.archetype === archetype
        && r.work_mode === work_mode
    );
  }

  let roleId = id;
  if (existingIdx >= 0) {
    roleId = data.roles[existingIdx].id;
  } else if (!roleId) {
    const isDefaultTitle = computedTitle.toLowerCase() === defaultArchTitle.toLowerCase();
    const base = isDefaultTitle ? `default-${archetype}` : slugifyRoleId(computedTitle);
    roleId = base;
    if (data.roles.some(r => r.id === roleId)) {
      roleId = `${base}-${work_mode}`;
      let suffix = 2;
      while (data.roles.some(r => r.id === roleId)) {
        roleId = `${base}-${suffix++}`;
      }
    }
  }

  const prev = existingIdx >= 0 ? data.roles[existingIdx] : null;
  const skills = Array.isArray(preferred_skills)
    ? preferred_skills
    : (prev && prev.archetype === archetype && Array.isArray(prev.preferred_skills)
      ? prev.preferred_skills
      : (archObj.default_skills || []));

  const entry = {
    id: roleId,
    title: computedTitle,
    archetype,
    work_mode,
    default_profile: profile,
    note: String(note || "").trim(),
    preferred_skills: skills
  };
  const nextFocus = Array.isArray(focus_areas) ? focus_areas.map(s => String(s || "").trim()).filter(Boolean) : prev?.focus_areas;
  if (Array.isArray(nextFocus) && nextFocus.length > 0) entry.focus_areas = nextFocus;
  const nextHint = governance_hint !== undefined ? String(governance_hint || "").trim() : prev?.governance_hint;
  if (nextHint) entry.governance_hint = nextHint;
  const nextFraming = subagent_framing !== undefined ? String(subagent_framing || "").trim() : prev?.subagent_framing;
  if (nextFraming) entry.subagent_framing = nextFraming;

  if (existingIdx >= 0) {
    data.roles[existingIdx] = entry;
  } else {
    data.roles.push(entry);
  }
  data.active_role_id = entry.id;
  savePersonas(data);
  return entry;
}

function extractRoleTitleFromPrompt(prompt, archObj) {
  const clean = String(prompt || "").trim().replace(/\s+/g, " ");
  if (/\bceo\b/i.test(clean)) return "CEO";
  const prefixMatch = clean.match(/^((?:[A-Z0-9&][A-Za-z0-9&/+.-]*\s+){0,6}[A-Z][A-Za-z0-9/+.-]*)\s+(?:managing|leading|overseeing|building|owning|focused on|responsible for|who|running|handling|designing)\b/);
  if (prefixMatch && prefixMatch[1].trim().length >= 3 && prefixMatch[1].trim().length <= 44) {
    return prefixMatch[1].trim();
  }
  const asMatch = clean.match(/\bas\s+(?:a|an)\s+([A-Za-z0-9&/+\s-]{3,42}?)(?:[.,;]|$)/i);
  if (asMatch) {
    return asMatch[1].trim().replace(/\b\w/g, c => c.toUpperCase());
  }
  if (clean.length <= 36 && !/[.!?]/.test(clean)) {
    return clean.replace(/\b\w/g, c => c.toUpperCase());
  }
  return archObj.label.replace(/\s*\(.*\)$/, "").trim();
}

export function generateRoleFromPrompt({ prompt, useLocalCli = false } = {}) {
  const text = String(prompt || "").trim();
  if (!text) throw new Error("Role description prompt is required.");

  const personasCatalog = getCatalog("personas").archetypes || [];
  const skillsCatalog = getCatalog("skills").skills || [];
  const validSkillIds = new Set(skillsCatalog.map(s => s.id));

  if (useLocalCli && process.env.LOOPCRAFT_AI_CLI) {
    const cliParts = String(process.env.LOOPCRAFT_AI_CLI).trim().split(/\s+/);
    const aiRes = spawnSync(cliParts[0], [...cliParts.slice(1), `Return JSON {title,archetype,work_mode,default_profile,note,focus_areas,preferred_skills,governance_hint,subagent_framing} for role: ${text}`], {
      encoding: "utf8",
      timeout: 8000
    });
    if (aiRes.status === 0 && aiRes.stdout) {
      const jsonMatch = aiRes.stdout.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        try {
          const parsed = JSON.parse(jsonMatch[0]);
          if (parsed?.title && parsed?.archetype) {
            return {
              id: slugifyRoleId(parsed.title),
              title: String(parsed.title).trim(),
              archetype: parsed.archetype,
              work_mode: parsed.work_mode === "solo" ? "solo" : "dayjob",
              default_profile: parsed.default_profile || "governed",
              governance_hint: String(parsed.governance_hint || "").trim(),
              summary: String(parsed.note || parsed.summary || text).trim(),
              note: String(parsed.note || text).trim(),
              focus_areas: Array.isArray(parsed.focus_areas) ? parsed.focus_areas.slice(0, 5) : [],
              preferred_skills: (Array.isArray(parsed.preferred_skills) ? parsed.preferred_skills : []).filter(id => validSkillIds.has(id)),
              subagent_framing: String(parsed.subagent_framing || "").trim(),
              source: "local-cli"
            };
          }
        } catch {}
      }
    }
  }

  let archetype = "fullstack";
  if (/\bceo\b|\bchief\s+executive\b|\bexecutive\s+operator\b|\broadmap\s+priorit|\bstrategic\s+direction\b/i.test(text)) {
    archetype = "ceo";
  } else if (/\bfounder\b|\bindie\b|\bmvp\b|\bgreenfield\b/i.test(text)) {
    archetype = "founder";
  } else if (/\bciso\b|\bsecurity\s+architect\b|\bstaff\b|\bprincipal\b|\btech\s+lead\b|\barchitect\b/i.test(text)) {
    archetype = "lead";
  } else if (/\bdjango\b|\bpostgres\b|\bbackend\b|\bplatform\b|\bapi\b|\binfra/i.test(text)) {
    archetype = "backend";
  } else if (/\bfrontend\b|\breact\b|\bnext\.?js\b|\bvue\b|\bui\/ux\b|\bdesign\b/i.test(text)) {
    archetype = "frontend";
  }

  const archObj = personasCatalog.find(a => a.id === archetype) || personasCatalog[0] || {
    id: "fullstack",
    label: "Full-Stack Developer",
    default_skills: ["graphify", "ponytail", "archify"],
    studio_focus: "End-to-end delivery with clean contracts and tests."
  };

  const soloMatch = /\bsolo\b|\bpersonal\b|\bindie\b|\bgreenfield\b|\bfew\s+apps\b|\bstartup\b|\bmy\s+own\b/i.test(text);
  const work_mode = soloMatch ? "solo" : "dayjob";
  let default_profile = work_mode === "solo" ? "autonomous" : "governed";
  if (/\bobserver\b|\bread[- ]?only\b|\bl0\b/i.test(text)) default_profile = "observer";
  else if (/\bpatrol\b|\bl2\b|\bsentinel\b/i.test(text)) default_profile = "patrol";
  else if (/\bautonom|\bl3\b/i.test(text)) default_profile = "autonomous";
  else if (/\bgoverned\b|\bl1\b|\bday[- ]?job\b|\bcompliance\b|\benterprise\b/i.test(text)) default_profile = "governed";

  const title = extractRoleTitleFromPrompt(text, archObj);
  const id = slugifyRoleId(title);

  const skillSet = new Set(archObj.default_skills || ["graphify", "ponytail", "archify"]);
  if (/\bdjango\b|\bpostgres\b|\bsql\b|\bdatabase\b|\bprisma\b/i.test(text)) skillSet.add("supabase-postgres-best-practices");
  if (/\breact\b|\bui\b|\bux\b|\bdesign\b|\bfrontend\b/i.test(text)) {
    skillSet.add("ui-ux-pro-max");
    skillSet.add("impeccable");
  }
  if (/\bceo\b|\bstrategy\b|\broadmap\b|\bdecision|\bdocs\b|\brelease\b/i.test(text)) skillSet.add("humanizer");
  const preferred_skills = [...skillSet].filter(s => validSkillIds.has(s));

  const focusMap = {
    ceo: ["Strategic roadmap & priority gating", "Cross-enclave delegation & blast-radius control", "Trade-off, risk & release readiness sign-off", "Concise BLUF executive decision synthesis"],
    founder: ["Rapid MVP delivery with guarded defaults", "Product outcomes & UX polish", "Minimal architecture without premature abstraction"],
    lead: ["Multi-repo architecture & API contracts", "Security boundaries, STRIDE & brownfield CVE gates", "Rigorous two-stage Proof Bundle sign-off"],
    backend: ["Schema migrations, indexing & query complexity", "AuthZ/IDOR boundaries & input validation", "Deterministic API & service tests"],
    frontend: ["Visual hierarchy & design system tokens", "Accessible interaction polish & responsive states", "Playwright browser verification & screenshots"],
    fullstack: ["End-to-end API, DB & UI delivery", "Minimal idiomatic diffs with Red-Green TDD", "Verified Proof Bundles before merge"]
  };
  const focus_areas = [...(focusMap[archetype] || focusMap.fullstack)];
  if (/\bsecurity\b|\bappsec\b|\bauth\b/i.test(text) && !focus_areas.some(f => /security/i.test(f))) {
    focus_areas.unshift("5-point STRIDE threat modeling & negative authZ testing");
  }
  if (/\bstrategy\b|\bproduct\b|\brelease\b/i.test(text) && archetype !== "ceo") {
    focus_areas.push("Release readiness & strategic trade-off alignment");
  }

  const governanceHints = {
    observer: "L0 Scout (Read-Only): audits & specs only — zero repository writes.",
    governed: "L1 Steward (Governed Default): human plan sign-off, Deletion Narratives & stops before git push.",
    patrol: "L2 Sentinel: automated CI triage & Draft PR preparation stopping before merge.",
    autonomous: "L3 Autopilot: fast autonomous waves after Goal Package approval, gated by verify.sh + Proof Bundles."
  };
  const governance_hint = governanceHints[default_profile] || governanceHints.governed;
  const subagent_framing = `Frame Studio, Board (CTO/CISO), and Proof summaries for ${title}: emphasize ${focus_areas.slice(0, 3).join(", ")}.`;
  const note = text.length > 220 ? `${text.slice(0, 217).trim()}...` : text;

  return {
    id,
    title,
    archetype,
    work_mode,
    default_profile,
    governance_hint,
    summary: archObj.summary || note,
    note,
    focus_areas: focus_areas.slice(0, 4),
    preferred_skills,
    subagent_framing,
    source: "smart-template"
  };
}

export function deleteRole(roleId) {
  const data = loadPersonas();
  if (data.roles.length <= 1) {
    throw new Error("At least one persona role must remain.");
  }
  if (data.active_role_id === roleId) {
    throw new Error("Cannot delete the active role. Switch to another role first.");
  }
  const before = data.roles.length;
  data.roles = data.roles.filter(r => r.id !== roleId);
  if (data.roles.length === before) {
    throw new Error(`Role '${roleId}' not found.`);
  }
  savePersonas(data);
  return getActivePersona();
}

// ── Smart Directory & Worktree-Aware Multi-Repo Inspection ───────────────────
function isGitWorktreeFile(gitPath) {
  try {
    return fs.statSync(gitPath).isFile();
  } catch {
    return false;
  }
}

export function isUnsafeRootPath(dirPath) {
  const resolved = canonicalPath(dirPath);
  const homeReal = canonicalPath(getHome());
  const unsafe = new Set([
    path.parse(resolved).root,
    homeReal,
    path.join(homeReal, "Desktop"),
    path.join(homeReal, "Downloads"),
    path.join(homeReal, "Documents"),
    "/tmp",
    "/private/tmp"
  ]);
  return unsafe.has(resolved);
}

export function detectTopology(cwd) {
  const absCwd = canonicalPath(cwd);
  const dotGit = path.join(absCwd, ".git");
  if (fs.existsSync(dotGit)) {
    const isWt = isGitWorktreeFile(dotGit);
    return {
      kind: "single-repo",
      repos: [path.basename(absCwd)],
      worktrees: isWt ? [path.basename(absCwd)] : []
    };
  }

  const repos = [];
  const worktrees = [];
  try {
    for (const entry of fs.readdirSync(absCwd, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const childGit = path.join(absCwd, entry.name, ".git");
      if (fs.existsSync(childGit)) {
        if (isGitWorktreeFile(childGit)) worktrees.push(entry.name);
        else repos.push(entry.name);
      }
    }
  } catch {}

  if (repos.length > 0 || worktrees.length > 0) {
    return {
      kind: "multi-repo",
      repos: repos.sort(),
      worktrees: worktrees.sort()
    };
  }
  return { kind: "directory", repos: [], worktrees: [] };
}

export function scanStackSignals(targetDir) {
  const abs = canonicalPath(targetDir);
  const signals = new Set();
  const topo = detectTopology(abs);
  if (topo.kind === "multi-repo") signals.add("multi-repo");

  const dirsToCheck = [abs];
  if (topo.kind === "multi-repo") {
    for (const r of topo.repos.slice(0, 8)) {
      dirsToCheck.push(path.join(abs, r));
    }
  }

  for (const d of dirsToCheck) {
    let entries = [];
    try {
      entries = fs.readdirSync(d);
    } catch {
      continue;
    }
    const set = new Set(entries);
    if (set.has("pyproject.toml") || set.has("requirements.txt") || set.has("manage.py")) signals.add("python");
    if (set.has("manage.py")) {
      signals.add("django");
      signals.add("postgres");
    }
    if (set.has("package.json")) {
      signals.add("node");
      const pkg = readJsonSafe(path.join(d, "package.json"), {});
      const allDeps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
      if (allDeps.react || allDeps.next || allDeps.vue || allDeps.svelte || allDeps.tailwindcss) {
        signals.add("frontend");
      }
      if (allDeps.prisma || allDeps["@prisma/client"] || allDeps.pg || allDeps["@supabase/supabase-js"]) {
        signals.add("postgres");
      }
    }
    if (set.has("prisma") || set.has("migrations") || entries.some(f => f.endsWith(".sql"))) {
      signals.add("postgres");
    }
    if (set.has("go.mod")) signals.add("go");
  }

  return {
    topology: topo,
    signals: [...signals].sort()
  };
}

export function discoverCandidateWorkspaces() {
  const homeReal = canonicalPath(getHome());
  const roots = [
    path.join(homeReal, "Documents", "Github"),
    path.join(homeReal, "Documents", "My_devs"),
    path.join(homeReal, "Projects"),
    path.join(homeReal, "Developer"),
    path.join(homeReal, "Code"),
    path.join(homeReal, "src"),
    path.join(homeReal, "github"),
    path.join(homeReal, "Documents")
  ];

  const seen = new Set();
  const candidates = [];
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith(".")) continue;
      const full = canonicalPath(path.join(root, e.name));
      if (seen.has(full) || isUnsafeRootPath(full)) continue;
      const topo = detectTopology(full);
      if (topo.kind === "single-repo" || topo.kind === "multi-repo") {
        seen.add(full);
        candidates.push({
          path: full,
          name: e.name,
          topology: topo.kind,
          repo_count: topo.repos.length,
          worktree_count: topo.worktrees.length
        });
      }
    }
  }
  return candidates.slice(0, 15);
}

export function computeSkillRecommendations({ archetype = "fullstack", signals = [] } = {}) {
  const catalog = getCatalog("skills");
  const installed = findInstalledSkillDirs();
  const sigSet = new Set(signals);

  return (catalog.skills || []).map(sk => {
    const tier = sk.tier || (sk.bundled ? "core" : "optional");
    const isCore = tier === "core";
    const inPreset = Array.isArray(sk.presets) && sk.presets.includes(archetype);
    const inStack = Array.isArray(sk.detect_signals) && sk.detect_signals.some(s => sigSet.has(s));
    const recommended = isCore || inPreset || inStack;
    const isInstalled = (sk.local_names || [sk.id]).some(n => installed.has(n));

    let reason = "Optional add-on";
    if (isCore) reason = "Core kernel (required)";
    else if (inPreset && inStack) reason = `Preset (${archetype}) + stack match`;
    else if (inPreset) reason = `Preset (${archetype})`;
    else if (inStack) reason = `Detected in repo (${sk.detect_signals.filter(s => sigSet.has(s)).join(", ")})`;

    return {
      ...sk,
      tier,
      recommended,
      installed: isInstalled,
      reason
    };
  });
}

// ── Workspaces & Enclave Management (~/.loopcraft/user/) ─────────────────────
export function loadWorkspaces() {
  migrateLegacyUserState();
  return readJsonSafe(path.join(getUserHome(), "workspaces.json"), {
    version: "6.0",
    default_ai_coauthor: "omit",
    workspaces: []
  });
}

export function saveWorkspaces(wsData) {
  migrateLegacyUserState();
  writeJson(path.join(getUserHome(), "workspaces.json"), wsData);
  return wsData;
}

export function getEnclaveDir(enclaveName) {
  migrateLegacyUserState();
  return path.join(getUserHome(), "enclaves", enclaveName);
}

export function deriveTicketPrefix(enclaveName) {
  const clean = String(enclaveName || "LC").replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  return (clean.slice(0, 3) || "LC");
}

export function ensureEnclaveScaffold(name, options = {}) {
  const dir = getEnclaveDir(name);
  ensureDir(path.join(dir, "initiatives"));
  ensureDir(path.join(dir, "skills"));
  ensureDir(path.join(dir, "tickets"));

  const dec = path.join(dir, "decisions.md");
  if (!fs.existsSync(dec)) {
    fs.writeFileSync(dec, `# Architectural Decisions — Enclave: ${name}\n\n<!-- Durable 'why' ADRs only. -->\n`, "utf8");
  }
  const gloss = path.join(dir, "glossary.md");
  if (!fs.existsSync(gloss)) {
    fs.writeFileSync(gloss, `# Domain Glossary — Enclave: ${name}\n\n`, "utf8");
  }
  const conv = path.join(dir, "conventions.md");
  if (!fs.existsSync(conv)) {
    fs.writeFileSync(conv, `# Conventions — Enclave: ${name}\n\n`, "utf8");
  }
  const pf = path.join(dir, "preflight.json");
  if (!fs.existsSync(pf)) {
    writeJson(pf, { version: "6.0", checks: [] });
  }
  const boardPath = path.join(dir, "board.json");
  if (!fs.existsSync(boardPath)) {
    const defBoard = getCatalog("board");
    writeJson(boardPath, {
      version: "6.0",
      enclave: name,
      ticket_prefix: options.ticket_prefix || deriveTicketPrefix(name),
      next_seq: 101,
      columns: defBoard.columns || DEFAULT_BOARD_COLUMNS
    });
  }
  const idxPath = path.join(dir, "tickets", "index.json");
  if (!fs.existsSync(idxPath)) {
    writeJson(idxPath, { version: "6.0", enclave: name, tickets: [] });
  }
  return dir;
}

export function bindEnclave({ name, targetPath, profile = "governed", scopes = [], coauthor = "omit", ticketPrefix = "", roleId = "", vpnUrl = "" }) {
  const resolved = canonicalPath(targetPath);
  const topo = detectTopology(resolved);
  const prefix = ticketPrefix || deriveTicketPrefix(name);
  const encDir = ensureEnclaveScaffold(name, { ticket_prefix: prefix });

  if (vpnUrl) {
    const pfPath = path.join(encDir, "preflight.json");
    const pf = readJsonSafe(pfPath, { version: "6.0", checks: [] });
    pf.checks = (pf.checks || []).filter(c => c.id !== "vpn-reachability");
    pf.checks.push({
      id: "vpn-reachability",
      name: "Corporate VPN / Internal QA Reachability",
      enabled: true,
      type: "http",
      target: vpnUrl,
      timeout_seconds: 4,
      failure_signatures: ["403", "ECONNREFUSED", "ETIMEDOUT", "ENOTFOUND"],
      prompt_message: `Internal target (${vpnUrl}) returned 403/timeout. Connect to VPN and reply 'connected' to resume QA.`
    });
    writeJson(pfPath, pf);
  }

  const wsData = loadWorkspaces();
  wsData.workspaces = (wsData.workspaces || []).filter(w => canonicalPath(w.path) !== resolved && w.enclave !== name);
  const entry = {
    path: resolved,
    profile,
    enclave: name,
    role_id: roleId || getActivePersona().active.id,
    multi_repo: topo.kind === "multi-repo",
    commit_conventions: {
      format: "<type>(<scope>): <summary>",
      known_scopes: scopes,
      ticket_prefix: prefix,
      ai_coauthor: coauthor
    }
  };
  wsData.workspaces.push(entry);
  saveWorkspaces(wsData);
  return entry;
}

export function resolveWorkspace(cwd) {
  const profilesData = getCatalog("profiles");
  const wsData = loadWorkspaces();
  const absCwd = canonicalPath(cwd);

  let matchedWs = null;
  let bestLen = -1;
  for (const ws of wsData.workspaces || []) {
    if (!ws.path) continue;
    const resolved = canonicalPath(ws.path);
    const sep = resolved.endsWith(path.sep) ? "" : path.sep;
    if (absCwd === resolved || absCwd.startsWith(resolved + sep)) {
      if (resolved.length > bestLen) {
        bestLen = resolved.length;
        matchedWs = ws;
      }
    }
  }

  const repoCfg = readJsonSafe(path.join(absCwd, ".loop", "config.json"), {});
  const profileSource = repoCfg.profile ? ".loop/config.json" : (matchedWs ? "enclave" : "default");
  const profileName = repoCfg.profile || matchedWs?.profile || profilesData.default_profile || "governed";
  const profileObj = (profilesData.profiles || {})[profileName] || { level: "L1", level_name: "Steward" };
  const enclave = matchedWs?.enclave || "unbound";

  const personas = loadPersonas();
  const roleObj = (matchedWs?.role_id && personas.roles.find(r => r.id === matchedWs.role_id))
    || personas.roles.find(r => r.id === personas.active_role_id)
    || personas.roles[0];

  return {
    profile: profileName,
    profile_source: profileSource,
    level: profileObj.level || "L1",
    level_name: profileObj.level_name || "Steward",
    enclave,
    workspace_path: matchedWs?.path || absCwd,
    role_id: roleObj?.id || "",
    persona: roleObj,
    commit_conventions: matchedWs?.commit_conventions || {
      format: "<type>(<scope>): <summary>",
      known_scopes: [],
      ticket_prefix: deriveTicketPrefix(enclave),
      ai_coauthor: wsData.default_ai_coauthor || "omit"
    },
    budgets: profileObj.budgets || { max_iterations: 5, max_same_failure_repeats: 2 }
  };
}

export function resolveEnclaveWorkspace(enclaveName, fallbackCwd = process.cwd()) {
  if (!enclaveName || enclaveName === "unbound" || enclaveName === "default") {
    return resolveWorkspace(fallbackCwd);
  }
  const wsData = loadWorkspaces();
  const matchedWs = (wsData.workspaces || []).find(w => w.enclave === enclaveName);
  if (!matchedWs) {
    return resolveWorkspace(fallbackCwd);
  }
  if (matchedWs.path) {
    const resolvedByPath = resolveWorkspace(matchedWs.path);
    if (resolvedByPath.enclave === matchedWs.enclave) {
      return resolvedByPath;
    }
  }
  const profilesData = getCatalog("profiles");
  const profileName = matchedWs.profile || profilesData.default_profile || "governed";
  const profileObj = (profilesData.profiles || {})[profileName] || { level: "L1", level_name: "Steward" };
  const personas = loadPersonas();
  const roleObj = (matchedWs.role_id && personas.roles.find(r => r.id === matchedWs.role_id))
    || personas.roles.find(r => r.id === personas.active_role_id)
    || personas.roles[0];

  return {
    profile: profileName,
    profile_source: "enclave",
    level: profileObj.level || "L1",
    level_name: profileObj.level_name || "Steward",
    enclave: matchedWs.enclave,
    workspace_path: matchedWs.path ? canonicalPath(matchedWs.path) : canonicalPath(fallbackCwd),
    role_id: roleObj?.id || "",
    persona: roleObj,
    commit_conventions: matchedWs.commit_conventions || {
      format: "<type>(<scope>): <summary>",
      known_scopes: [],
      ticket_prefix: deriveTicketPrefix(matchedWs.enclave),
      ai_coauthor: wsData.default_ai_coauthor || "omit"
    },
    budgets: profileObj.budgets || { max_iterations: 5, max_same_failure_repeats: 2 }
  };
}

// ── Jira-Familiar + Customizable Kanban Board & Ticket Store ─────────────────
export function getBoard(enclaveName) {
  const enc = enclaveName && enclaveName !== "unbound" ? enclaveName : "default";
  const dir = ensureEnclaveScaffold(enc);
  return readJsonSafe(path.join(dir, "board.json"), {
    version: "6.0",
    enclave: enc,
    ticket_prefix: deriveTicketPrefix(enc),
    next_seq: 101,
    columns: DEFAULT_BOARD_COLUMNS
  });
}

export function saveBoard(enclaveName, boardData) {
  const enc = enclaveName && enclaveName !== "unbound" ? enclaveName : "default";
  const dir = ensureEnclaveScaffold(enc);
  for (const col of boardData.columns || []) {
    if (!LIFECYCLE_STAGES.includes(col.stage)) {
      throw new Error(`Invalid stage '${col.stage}' for column '${col.title}'. Must be one of: ${LIFECYCLE_STAGES.join(", ")}`);
    }
  }
  writeJson(path.join(dir, "board.json"), boardData);
  return boardData;
}

export function addBoardColumn(enclaveName, { title, stage = "active", position }) {
  const board = getBoard(enclaveName);
  const slug = String(title || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  if (!slug) throw new Error("Column title is required.");
  if (!LIFECYCLE_STAGES.includes(stage)) {
    throw new Error(`Stage must be one of: ${LIFECYCLE_STAGES.join(", ")}`);
  }
  if (board.columns.some(c => c.id === slug)) {
    throw new Error(`Column '${slug}' already exists.`);
  }
  const col = { id: slug, title: title.trim(), stage, wip_limit: 0 };
  if (typeof position === "number" && position >= 0 && position <= board.columns.length) {
    board.columns.splice(position, 0, col);
  } else {
    // Insert right before Done column by default
    const doneIdx = board.columns.findIndex(c => c.stage === "done");
    if (doneIdx >= 0) board.columns.splice(doneIdx, 0, col);
    else board.columns.push(col);
  }
  return saveBoard(enclaveName, board);
}

export function renameBoardColumn(enclaveName, columnId, newTitle) {
  const board = getBoard(enclaveName);
  const col = board.columns.find(c => c.id === columnId);
  if (!col) throw new Error(`Column '${columnId}' not found.`);
  col.title = String(newTitle || "").trim() || col.title;
  return saveBoard(enclaveName, board);
}

export function removeBoardColumn(enclaveName, columnId) {
  const board = getBoard(enclaveName);
  const idx = board.columns.findIndex(c => c.id === columnId);
  if (idx < 0) throw new Error(`Column '${columnId}' not found.`);
  if (board.columns.length <= 2) throw new Error("Board must retain at least 2 columns.");
  const target = board.columns[idx];
  const fallback = board.columns.find(c => c.id !== columnId && c.stage === target.stage) || board.columns[0];
  board.columns.splice(idx, 1);
  saveBoard(enclaveName, board);

  // Re-home any tickets in deleted column to fallback column
  const tickets = listTickets(enclaveName);
  for (const t of tickets) {
    if (t.column === columnId) {
      updateTicket(enclaveName, t.id, { column: fallback.id });
    }
  }
  return board;
}

function renderTicketMarkdown(ticket) {
  return [
    "---",
    `id: ${ticket.id}`,
    `title: ${JSON.stringify(ticket.title)}`,
    `column: ${ticket.column}`,
    `stage: ${ticket.stage}`,
    `priority: ${ticket.priority}`,
    `type: ${ticket.type}`,
    `external_ref: ${JSON.stringify(ticket.external_ref || "")}`,
    `repos: ${JSON.stringify(ticket.repos || [])}`,
    `worktree: ${JSON.stringify(ticket.worktree || "")}`,
    `harness: ${JSON.stringify(ticket.harness || "")}`,
    `proof_slug: ${JSON.stringify(ticket.proof_slug || "")}`,
    `created_at: ${ticket.created_at}`,
    `updated_at: ${ticket.updated_at}`,
    "---",
    "",
    "## Problem / Goal",
    ticket.description || "_Describe the desired outcome and constraints._",
    "",
    "## Acceptance Criteria",
    ...(ticket.acceptance?.length ? ticket.acceptance.map(a => `- [ ] ${a}`) : ["- [ ] Deterministic verify.sh passes (exit 0)"]),
    ""
  ].join("\n");
}

export function listTickets(enclaveName) {
  const enc = enclaveName && enclaveName !== "unbound" ? enclaveName : "default";
  const dir = ensureEnclaveScaffold(enc);
  const idx = readJsonSafe(path.join(dir, "tickets", "index.json"), { tickets: [] });
  return idx.tickets || [];
}

export function createTicket(enclaveName, input) {
  const enc = enclaveName && enclaveName !== "unbound" ? enclaveName : "default";
  const dir = ensureEnclaveScaffold(enc);
  const board = getBoard(enc);
  const idxPath = path.join(dir, "tickets", "index.json");
  const idx = readJsonSafe(idxPath, { version: "6.0", enclave: enc, tickets: [] });

  const id = `${board.ticket_prefix}-${board.next_seq}`;
  board.next_seq += 1;
  saveBoard(enc, board);

  const defaultCol = board.columns[0] || DEFAULT_BOARD_COLUMNS[0];
  const chosenCol = board.columns.find(c => c.id === input.column || c.title.toLowerCase() === String(input.column || "").toLowerCase()) || defaultCol;
  const now = new Date().toISOString();

  const ticket = {
    id,
    enclave: enc,
    title: String(input.title || "Untitled Ticket").trim(),
    description: String(input.description || "").trim(),
    column: chosenCol.id,
    column_title: chosenCol.title,
    stage: chosenCol.stage,
    priority: input.priority || "P2",
    type: input.type || "feature",
    external_ref: String(input.external_ref || "").trim(),
    repos: Array.isArray(input.repos) ? input.repos : [],
    worktree: String(input.worktree || "").trim(),
    harness: String(input.harness || "").trim(),
    proof_slug: String(input.proof_slug || "").trim(),
    acceptance: Array.isArray(input.acceptance) ? input.acceptance : [],
    created_at: now,
    updated_at: now
  };

  idx.tickets.push(ticket);
  writeJson(idxPath, idx);
  fs.writeFileSync(path.join(dir, "tickets", `${id}.md`), renderTicketMarkdown(ticket), "utf8");
  return ticket;
}

export function updateTicket(enclaveName, ticketId, patch) {
  const enc = enclaveName && enclaveName !== "unbound" ? enclaveName : "default";
  const dir = ensureEnclaveScaffold(enc);
  const board = getBoard(enc);
  const idxPath = path.join(dir, "tickets", "index.json");
  const idx = readJsonSafe(idxPath, { version: "6.0", enclave: enc, tickets: [] });

  const ticket = (idx.tickets || []).find(t => t.id.toUpperCase() === String(ticketId).toUpperCase());
  if (!ticket) throw new Error(`Ticket '${ticketId}' not found in enclave '${enc}'.`);

  const prevStage = ticket.stage;
  if (patch.column) {
    const col = board.columns.find(
      c => c.id === patch.column || c.title.toLowerCase() === String(patch.column).toLowerCase() || c.stage === patch.column
    );
    if (!col) throw new Error(`Column '${patch.column}' not found on board.`);
    ticket.column = col.id;
    ticket.column_title = col.title;
    ticket.stage = col.stage;
  }

  for (const field of ["title", "description", "priority", "type", "external_ref", "worktree", "harness", "proof_slug"]) {
    if (patch[field] !== undefined) ticket[field] = String(patch[field]).trim();
  }
  if (Array.isArray(patch.repos)) ticket.repos = patch.repos;
  if (Array.isArray(patch.acceptance)) ticket.acceptance = patch.acceptance;
  ticket.updated_at = new Date().toISOString();

  writeJson(idxPath, idx);
  fs.writeFileSync(path.join(dir, "tickets", `${ticket.id}.md`), renderTicketMarkdown(ticket), "utf8");

  if (prevStage !== "done" && ticket.stage === "done" && !patch.skipDistill) {
    try {
      const wsAll = loadWorkspaces().workspaces || [];
      const matchedWs = wsAll.find(w => w.enclave === enc);
      distillEnclaveBrain({
        enclave: enc,
        ticketId: ticket.id,
        repoDir: matchedWs?.path || process.cwd()
      });
    } catch {}
  }

  return ticket;
}

export function deleteTicket(enclaveName, ticketId) {
  const enc = enclaveName && enclaveName !== "unbound" ? enclaveName : "default";
  const dir = ensureEnclaveScaffold(enc);
  const idxPath = path.join(dir, "tickets", "index.json");
  const idx = readJsonSafe(idxPath, { version: "6.0", enclave: enc, tickets: [] });
  const before = idx.tickets.length;
  idx.tickets = idx.tickets.filter(t => t.id.toUpperCase() !== String(ticketId).toUpperCase());
  if (idx.tickets.length === before) throw new Error(`Ticket '${ticketId}' not found.`);
  writeJson(idxPath, idx);
  const md = path.join(dir, "tickets", `${ticketId.toUpperCase()}.md`);
  if (fs.existsSync(md)) fs.unlinkSync(md);
  return { deleted: ticketId.toUpperCase() };
}

// ── Install State Manifest (~/.loopcraft/.installed.json) ───────────────────
export const USER_SCHEMA_VERSION = 1;

export function getOsVersion() {
  const pkg = readJsonSafe(path.join(PKG_ROOT, "package.json"), { version: "6.0.0" });
  return String(pkg.version || "6.0.0");
}

export function getInstalledManifestPath() {
  return path.join(getLcHome(), ".installed.json");
}

export function loadInstalledManifest() {
  return readJsonSafe(getInstalledManifestPath(), null);
}

export function isInstalled() {
  const m = loadInstalledManifest();
  return Boolean(m && m.version);
}

export function detectInstallMethod() {
  return fs.existsSync(path.join(PKG_ROOT, ".git")) ? "git-clone" : "npm";
}

export function writeInstalledManifest(extra = {}) {
  const existing = loadInstalledManifest() || {};
  const manifest = {
    ...existing,
    version: getOsVersion(),
    user_schema_version: USER_SCHEMA_VERSION,
    install_method: extra.install_method || existing.install_method || detectInstallMethod(),
    source_dir: extra.source_dir || PKG_ROOT,
    installed_at: extra.installed_at || existing.installed_at || new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...extra
  };
  writeJson(getInstalledManifestPath(), manifest);
  return manifest;
}

// ── Unified Skill Installer & Security Audit ────────────────────────────────
function materializeSkillDir(srcDir, dstDir) {
  if (!fs.existsSync(srcDir) || fs.existsSync(dstDir)) return false;
  ensureDir(path.dirname(dstDir));
  try {
    fs.symlinkSync(srcDir, dstDir, "dir");
    return true;
  } catch {
    fs.cpSync(srcDir, dstDir, { recursive: true });
    return true;
  }
}

function findMatchingEntry(dir, candidates) {
  if (!fs.existsSync(dir)) return null;
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const c of candidates) {
      const exact = entries.find(e => (e.isDirectory() || e.isSymbolicLink()) && e.name === c);
      if (exact) return { name: exact.name, fullPath: path.join(dir, exact.name) };
      const ci = entries.find(e => (e.isDirectory() || e.isSymbolicLink()) && e.name.toLowerCase() === c.toLowerCase());
      if (ci) return { name: ci.name, fullPath: path.join(dir, ci.name) };
    }
  } catch {}
  return null;
}

export function installSkillSafely(skillId) {
  const catalog = getCatalog("skills");
  const sk = (catalog.skills || []).find(s => s.id === skillId);
  if (!sk) throw new Error(`Unknown skill '${skillId}'`);
  if (sk.bundled) return { ok: true, id: skillId, output: "Bundled core skill already installed." };
  if (!sk.install) throw new Error(`Skill '${skillId}' has no install recipe.`);

  const rawParts = sk.install.trim().split(/\s+/).map(p => p.replace(/^['"]|['"]$/g, ""));
  const cmd = rawParts[0];
  const args = rawParts.slice(1);
  if (cmd === "npx" && args[0] === "skills" && args[1] === "add") {
    if (!args.includes("-g") && !args.includes("--global")) args.push("-g");
    if (!args.includes("-y") && !args.includes("--yes")) args.push("-y");
    if (!args.includes("-a") && !args.includes("--agent") && !args.includes("--all")) {
      args.push("-a", "*");
    }
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lc-skill-install-"));
  let res;
  try {
    res = spawnSync(cmd, args, {
      cwd: tmpDir,
      encoding: "utf8",
      timeout: 90_000,
      env: { ...process.env, CI: "true" }
    });

    const lcSkillsRoot = path.join(getLcHome(), "skills");
    const localNames = sk.local_names || [sk.id];
    const targetRoots = getSkillTargetRoots();
    const tmpRoots = [
      path.join(tmpDir, ".agents", "skills"),
      path.join(tmpDir, ".claude", "skills"),
      path.join(tmpDir, ".gemini", "config", "skills"),
      path.join(tmpDir, ".codex", "skills")
    ];

    let materializedNow = null;
    if (!findMatchingEntry(lcSkillsRoot, localNames)) {
      let found = null;
      for (const root of targetRoots) {
        found = findMatchingEntry(root, localNames);
        if (found) {
          const dst = path.join(lcSkillsRoot, found.name);
          if (materializeSkillDir(found.fullPath, dst)) materializedNow = dst;
          break;
        }
      }
      if (!found) {
        for (const root of tmpRoots) {
          found = findMatchingEntry(root, localNames);
          if (found) {
            const dst = path.join(lcSkillsRoot, found.name);
            ensureDir(lcSkillsRoot);
            fs.cpSync(found.fullPath, dst, { recursive: true });
            materializedNow = dst;
            break;
          }
        }
      }
    }

    const guard = path.join(getLcHome(), "bin", "guardrail.py");
    if (fs.existsSync(guard)) {
      const scanRoots = [lcSkillsRoot, ...targetRoots];
      for (const localName of localNames) {
        for (const root of scanRoots) {
          const md = path.join(root, localName, "SKILL.md");
          if (fs.existsSync(md)) {
            const audit = spawnSync("python3", [guard, "--audit-skill", md], { encoding: "utf8" });
            if (audit.status !== 0) {
              if (materializedNow && fs.existsSync(materializedNow)) {
                fs.rmSync(materializedNow, { recursive: true, force: true });
              }
              throw new Error(`Security audit failed for ${localName}: ${audit.stderr}`);
            }
          }
        }
      }
    }

    const installedAfter = findInstalledSkillDirs();
    const isPresent = localNames.some(n => installedAfter.has(n));
    const combinedOutput = [res.stdout, res.stderr, res.error?.message].filter(Boolean).join("\n").trim();

    if (!isPresent) {
      return {
        ok: false,
        id: skillId,
        exit_code: res.status ?? 1,
        error: `Skill '${skillId}' directory was not found after install.`,
        output: (combinedOutput || "No files installed into skill directories.").slice(0, 1200)
      };
    }

    return {
      ok: res.status === 0 || isPresent,
      id: skillId,
      exit_code: res.status ?? 0,
      output: (combinedOutput || "Completed").slice(0, 1200)
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

// ── Environment Probe ───────────────────────────────────────────────────────
export function probeEnvironment() {
  const h = getHome();
  const runtimes = [
    { id: "claude", name: "Claude Code", ok: fs.existsSync(path.join(h, ".claude")) || hasBin("claude") },
    { id: "antigravity", name: "Antigravity", ok: fs.existsSync(path.join(h, ".agents")) || hasBin("agy") },
    { id: "gemini", name: "Gemini CLI", ok: fs.existsSync(path.join(h, ".gemini")) || hasBin("gemini") },
    { id: "codex", name: "Codex CLI", ok: fs.existsSync(path.join(h, ".codex")) || hasBin("codex") }
  ];
  const scanners = ["gitleaks", "opengrep", "trivy", "osv-scanner"].map(id => ({
    id,
    ok: hasBin(id) || (id === "opengrep" && hasBin("semgrep"))
  }));
  const pyRes = spawnSync("python3", ["--version"], { encoding: "utf8" });
  const gitRes = spawnSync("git", ["--version"], { encoding: "utf8" });

  return {
    version: getOsVersion(),
    installed: isInstalled(),
    manifest: loadInstalledManifest(),
    platform: process.platform,
    system: [
      { id: "node", name: "Node.js", version: process.version, ok: true },
      { id: "python3", name: "Python 3", version: (pyRes.stdout || pyRes.stderr || "").trim().replace(/^Python\s+/i, "") || "missing", ok: pyRes.status === 0 },
      { id: "git", name: "Git", version: (gitRes.stdout || "").trim().replace(/^git version\s+/i, "") || "missing", ok: gitRes.status === 0 }
    ],
    runtimes,
    scanners,
    scanners_ready: `${scanners.filter(s => s.ok).length}/4`,
    token_tools: [
      { id: "rtk", name: "RTK", ok: hasBin("rtk") },
      { id: "graphify", name: "Graphify", ok: hasBin("graphify") || findInstalledSkillDirs().has("graphify") }
    ]
  };
}

// ── One-Command Worktree Helper ─────────────────────────────────────────────
export function createTicketWorktree(enclaveName, ticketId, repoDir = process.cwd()) {
  const ws = enclaveName ? resolveEnclaveWorkspace(enclaveName, repoDir) : resolveWorkspace(repoDir);
  const enc = enclaveName || (ws.enclave !== "unbound" ? ws.enclave : "default");
  const baseDir = canonicalPath(repoDir || ws.workspace_path || process.cwd());

  const topRes = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: baseDir, encoding: "utf8" });
  if (topRes.status !== 0) {
    throw new Error(`'${baseDir}' is not inside a git repository.`);
  }
  const repoRoot = canonicalPath(topRes.stdout.trim());
  const cleanId = String(ticketId || "").trim().toUpperCase();
  if (!cleanId) throw new Error("Ticket ID is required.");

  const wtName = `wt-${cleanId.toLowerCase()}`;
  const branch = `lc/${cleanId.toLowerCase()}`;
  const targetPath = path.resolve(repoRoot, "..", wtName);

  if (!fs.existsSync(targetPath)) {
    let addRes = spawnSync("git", ["worktree", "add", "-b", branch, targetPath, "HEAD"], { cwd: repoRoot, encoding: "utf8" });
    if (addRes.status !== 0) {
      addRes = spawnSync("git", ["worktree", "add", targetPath, branch], { cwd: repoRoot, encoding: "utf8" });
    }
    if (addRes.status !== 0) {
      throw new Error(`Failed creating git worktree: ${(addRes.stderr || addRes.stdout || "").trim()}`);
    }
  }

  let envCopied = false;
  const envExample = path.join(repoRoot, ".env.example");
  const envTarget = path.join(targetPath, ".env");
  if (fs.existsSync(envExample) && !fs.existsSync(envTarget)) {
    fs.copyFileSync(envExample, envTarget);
    envCopied = true;
  }

  const board = getBoard(enc);
  const activeCol = board.columns.find(c => c.stage === "active") || board.columns[0];
  const ticket = updateTicket(enc, cleanId, {
    worktree: wtName,
    column: activeCol?.id
  });

  return {
    ok: true,
    enclave: enc,
    ticket,
    worktree: wtName,
    worktree_path: canonicalPath(targetPath),
    branch,
    env_copied: envCopied
  };
}

// ── Automated Enclave Brain Distillation ────────────────────────────────────
export function distillEnclaveBrain({ enclave = "default", ticketId = "", repoDir = process.cwd() } = {}) {
  const enc = enclave && enclave !== "unbound" ? enclave : "default";
  const dir = ensureEnclaveScaffold(enc);
  const decPath = path.join(dir, "decisions.md");
  const existing = fs.existsSync(decPath) ? fs.readFileSync(decPath, "utf8") : `# Architectural Decisions — Enclave: ${enc}\n\n`;
  const today = new Date().toISOString().slice(0, 10);
  const baseRepo = canonicalPath(repoDir || process.cwd());
  const candidates = [];

  const attemptsFile = path.join(baseRepo, ".loop", "attempts.json");
  const attemptsDoc = readJsonSafe(attemptsFile, null);
  if (attemptsDoc && Array.isArray(attemptsDoc.attempts) && attemptsDoc.attempts.length > 0) {
    const bySig = new Map();
    for (const a of attemptsDoc.attempts) {
      if (!a?.sig || !a?.error) continue;
      if (!bySig.has(a.sig)) bySig.set(a.sig, a);
    }
    for (const [sig, item] of bySig.entries()) {
      const gate = String(item.gate || "verify").trim();
      const summary = String(item.error).replace(/\s+/g, " ").trim().slice(0, 140);
      candidates.push({
        key: `sig:${sig}`,
        title: `Resolved ${gate} pivot (${sig})${ticketId ? ` [${ticketId}]` : ""}`,
        body: `- **Source:** \`.loop/attempts.json\` (${gate}, sig \`${sig}\`)\n- **Lesson:** Guard against: \`${summary}\``
      });
    }
  }

  const reviewFile = path.join(baseRepo, ".loop", "artifacts", "review.md");
  if (fs.existsSync(reviewFile)) {
    const reviewText = fs.readFileSync(reviewFile, "utf8");
    const lines = reviewText.split(/\r?\n/);
    for (const line of lines) {
      if (/\[BLOCKING\]/i.test(line)) {
        const cleaned = line.replace(/^[-*#\s]+/, "").replace(/\[BLOCKING\]\s*/i, "").trim();
        if (!cleaned) continue;
        const shortTitle = cleaned.slice(0, 72);
        candidates.push({
          key: cleaned.slice(0, 64),
          title: `Review Gate Rule: ${shortTitle}${ticketId ? ` [${ticketId}]` : ""}`,
          body: `- **Source:** \`.loop/artifacts/review.md\`\n- **Constraint:** ${cleaned}`
        });
      }
    }
  }

  const appended = [];
  let nextContent = existing.trimEnd();
  for (const c of candidates) {
    if (nextContent.includes(c.key) || nextContent.includes(c.title)) continue;
    nextContent += `\n\n## ${today} — ${c.title}\n${c.body}`;
    appended.push(c.title);
  }
  if (appended.length > 0) {
    fs.writeFileSync(decPath, nextContent + "\n", "utf8");
  }

  return {
    ok: true,
    enclave: enc,
    added_count: appended.length,
    entries: appended,
    decisions_path: decPath
  };
}

// ── Self-Updater (12h Cache + Offline-Safe Probe + Dual-Mode Upgrade) ───────
export function isNewerVersion(latest, current) {
  const parse = v => String(v || "0").replace(/^v/i, "").split(/[-+]/)[0].split(".").map(n => Number(n) || 0);
  const a = parse(latest);
  const b = parse(current);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const av = a[i] || 0;
    const bv = b[i] || 0;
    if (av > bv) return true;
    if (av < bv) return false;
  }
  return false;
}

export async function checkForUpdates({ force = false, fetchImpl = fetch } = {}) {
  const current = getOsVersion();
  const cachePath = path.join(getLcHome(), "update-cache.json");
  const cache = readJsonSafe(cachePath, null);
  const twelveHoursMs = 12 * 60 * 60 * 1000;

  if (!force && cache && cache.checked_at && (Date.now() - Date.parse(cache.checked_at)) < twelveHoursMs) {
    return {
      ...cache,
      current_version: current,
      update_available: isNewerVersion(cache.latest_version, current),
      cached: true
    };
  }

  let latest = current;
  let releaseUrl = "https://github.com/muhammadraja/loopcraft-ol/releases";
  let source = "offline";

  const tryFetchJson = async (url) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2000);
    try {
      const res = await fetchImpl(url, {
        headers: { "User-Agent": "loopcraft-ol", Accept: "application/json" },
        signal: ctrl.signal
      });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const gh = await tryFetchJson("https://api.github.com/repos/muhammadraja/loopcraft-ol/releases/latest");
  if (gh?.tag_name) {
    latest = String(gh.tag_name).replace(/^v/i, "");
    releaseUrl = gh.html_url || releaseUrl;
    source = "github";
  } else {
    const npm = await tryFetchJson("https://registry.npmjs.org/loopcraft-ol/latest");
    if (npm?.version) {
      latest = String(npm.version);
      releaseUrl = "https://www.npmjs.com/package/loopcraft-ol";
      source = "npm";
    }
  }

  const result = {
    current_version: current,
    latest_version: latest,
    update_available: isNewerVersion(latest, current),
    release_url: releaseUrl,
    source,
    checked_at: new Date().toISOString()
  };
  try {
    writeJson(cachePath, result);
  } catch {}
  return { ...result, cached: false };
}

export function applyUpdate({ runCmd } = {}) {
  const exec = runCmd || ((cmd, args, opts) => spawnSync(cmd, args, { encoding: "utf8", ...opts }));
  const manifest = loadInstalledManifest() || {};
  const method = manifest.install_method || detectInstallMethod();
  const sourceDir = manifest.source_dir || PKG_ROOT;

  if (method === "git-clone") {
    const st = exec("git", ["status", "--porcelain"], { cwd: sourceDir });
    if (st.status !== 0) {
      return { ok: false, method, message: (st.stderr || st.stdout || "Unable to inspect git status.").trim() };
    }
    if ((st.stdout || "").trim().length > 0) {
      return {
        ok: false,
        dirty: true,
        method,
        message: "Local git clone has uncommitted changes — commit or stash before updating."
      };
    }
    const pull = exec("git", ["pull", "--ff-only"], { cwd: sourceDir });
    if (pull.status !== 0) {
      return { ok: false, method, message: (pull.stderr || pull.stdout || "git pull --ff-only failed.").trim() };
    }
    const testRes = exec("npm", ["test"], { cwd: sourceDir });
    if (testRes.status !== 0) {
      return { ok: false, method, message: (testRes.stderr || testRes.stdout || "npm test failed after pull.").trim() };
    }
    return {
      ok: true,
      method,
      needs_upgrade: true,
      output: (pull.stdout || "Pulled latest changes and verified tests.").trim()
    };
  }

  const npmRes = exec("npm", ["install", "-g", "loopcraft-ol@latest"], { cwd: sourceDir });
  if (npmRes.status !== 0) {
    return { ok: false, method, message: (npmRes.stderr || npmRes.stdout || "npm install -g failed.").trim() };
  }
  return {
    ok: true,
    method,
    needs_upgrade: true,
    output: (npmRes.stdout || "Installed loopcraft-ol@latest.").trim()
  };
}
