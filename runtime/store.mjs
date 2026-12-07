/**
 * LoopCraft Orchestration Layer (LoopCraft OL) v6.1.0 — Core State, Workspace, Persona, Skill Matrix & Kanban Store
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

export function resolveBin(bin, env = process.env) {
  const raw = String(bin || "").trim();
  if (!raw) return null;
  const exts = process.platform === "win32"
    ? String(env?.PATHEXT || process.env.PATHEXT || ".EXE;.CMD;.BAT;.COM").split(";").filter(Boolean)
    : [""];
  const isExecFile = (filePath) => {
    try {
      const st = fs.statSync(filePath);
      if (!st.isFile()) return false;
      if (process.platform === "win32") return true;
      fs.accessSync(filePath, fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  };
  if (raw.includes("/") || raw.includes("\\")) {
    for (const ext of exts) {
      const candidate = ext && !raw.toLowerCase().endsWith(ext.toLowerCase()) ? `${raw}${ext}` : raw;
      if (isExecFile(candidate)) return candidate;
    }
    return isExecFile(raw) ? raw : null;
  }
  const pathVal = env && Object.prototype.hasOwnProperty.call(env, "PATH")
    ? String(env.PATH || "")
    : String(process.env.PATH || "");
  for (const dir of pathVal.split(path.delimiter).filter(Boolean)) {
    for (const ext of exts) {
      const candidate = path.join(dir, ext ? `${raw}${ext}` : raw);
      if (isExecFile(candidate)) return candidate;
      if (!ext && isExecFile(path.join(dir, raw))) return path.join(dir, raw);
    }
  }
  return null;
}

export function hasBin(bin, env = process.env) {
  return resolveBin(bin, env) !== null;
}

export function getBinVersion(binPath, env = process.env) {
  if (!binPath) return null;
  try {
    const res = spawnSync(binPath, ["--version"], {
      env: env && Object.keys(env).length > 0 ? { ...process.env, ...env } : process.env,
      encoding: "utf8",
      shell: false,
      timeout: 2500
    });
    if (res.error) return null;
    const raw = `${res.stdout || ""}\n${res.stderr || ""}`.trim();
    if (!raw || (res.status !== 0 && !res.stdout)) return null;
    const firstLine = raw.split(/\r?\n/).map(l => l.trim()).find(Boolean) || "";
    return firstLine ? firstLine.slice(0, 80) : null;
  } catch {
    return null;
  }
}

export const HARNESS_SPECS = {
  claude: {
    id: "claude",
    name: "Claude Code",
    bin: "claude",
    config_rel: [".claude"],
    agent_rel: [".claude", "agents"],
    headless_supported: true,
    headless_cmd: "claude -p <prompt>"
  },
  antigravity: {
    id: "antigravity",
    name: "Antigravity",
    bin: "agy",
    config_rel: [".agents"],
    agent_rel: [".agents", "agents"],
    headless_supported: false,
    headless_cmd: null
  },
  gemini: {
    id: "gemini",
    name: "Gemini CLI",
    bin: "gemini",
    config_rel: [".gemini", "config"],
    fallback_config_rel: [".gemini"],
    agent_rel: [".gemini", "config", "agents"],
    headless_supported: true,
    headless_cmd: "gemini -p <prompt>"
  },
  codex: {
    id: "codex",
    name: "Codex CLI",
    bin: "codex",
    config_rel: [".codex"],
    agent_rel: [".codex", "agents"],
    headless_supported: true,
    headless_cmd: "codex exec <prompt>"
  }
};

export function getHarnessProfilePath() {
  return path.join(getUserHome(), "profile.json");
}

export function loadHarnessProfile() {
  const raw = readJsonSafe(getHarnessProfilePath(), {});
  const primary = raw && HARNESS_SPECS[raw.primary_harness] ? raw.primary_harness : null;
  const enabled = Array.isArray(raw?.enabled_harnesses)
    ? [...new Set(raw.enabled_harnesses.map(x => String(x || "").trim().toLowerCase()).filter(id => Boolean(HARNESS_SPECS[id])))]
    : [];
  const customPaths = {};
  if (raw?.custom_paths && typeof raw.custom_paths === "object") {
    for (const [k, v] of Object.entries(raw.custom_paths)) {
      if (HARNESS_SPECS[k] && typeof v === "string" && v.trim()) {
        customPaths[k] = v.trim();
      }
    }
  }
  return {
    primary_harness: primary,
    enabled_harnesses: enabled,
    custom_paths: customPaths,
    auth_mode: "delegated-cli",
    updated_at: typeof raw?.updated_at === "string" ? raw.updated_at : null
  };
}

export function saveHarnessProfile(cfg = {}) {
  const cur = loadHarnessProfile();
  const nextPrimary = cfg.primary_harness === null
    ? null
    : (cfg.primary_harness && HARNESS_SPECS[cfg.primary_harness] ? cfg.primary_harness : cur.primary_harness);
  const nextEnabled = Array.isArray(cfg.enabled_harnesses)
    ? [...new Set(cfg.enabled_harnesses.map(x => String(x || "").trim().toLowerCase()).filter(id => Boolean(HARNESS_SPECS[id])))]
    : cur.enabled_harnesses;
  const nextCustomPaths = { ...cur.custom_paths };
  if (cfg.custom_paths && typeof cfg.custom_paths === "object") {
    for (const [k, v] of Object.entries(cfg.custom_paths)) {
      if (!HARNESS_SPECS[k]) continue;
      if (v === null || v === "") delete nextCustomPaths[k];
      else if (typeof v === "string" && v.trim()) nextCustomPaths[k] = v.trim();
    }
  }
  const out = {
    primary_harness: nextPrimary,
    enabled_harnesses: nextEnabled,
    custom_paths: nextCustomPaths,
    auth_mode: "delegated-cli",
    updated_at: new Date().toISOString()
  };
  writeJson(getHarnessProfilePath(), out);
  return out;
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

export function assertSafePathSegment(raw, label = "identifier") {
  const val = String(raw || "").trim();
  if (
    !val ||
    val === "." ||
    val === ".." ||
    val.includes("..") ||
    val.includes("/") ||
    val.includes("\\") ||
    val.includes("\0") ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,80}$/.test(val)
  ) {
    const err = new Error(`Invalid ${label}: '${String(raw || "").slice(0, 48)}'.`);
    err.statusCode = 400;
    throw err;
  }
  return val;
}

export function getEnclaveDir(enclaveName) {
  migrateLegacyUserState();
  const safeName = assertSafePathSegment(enclaveName || "default", "enclave name");
  const enclavesRoot = canonicalPath(path.join(getUserHome(), "enclaves"));
  const target = canonicalPath(path.join(enclavesRoot, safeName));
  if (!target.startsWith(enclavesRoot + path.sep)) {
    const err = new Error(`Unsafe enclave path rejected for '${safeName}'.`);
    err.statusCode = 400;
    throw err;
  }
  return target;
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
  const des = path.join(dir, "design.md");
  if (!fs.existsSync(des)) {
    fs.writeFileSync(des, `# Design Tokens & Visual Decisions — Enclave: ${name}\n\n<!-- Curated visual direction, tokens, and approved UI specs. -->\n`, "utf8");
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
  invalidateStalledCache();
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
    `initiated_by: ${JSON.stringify(ticket.initiated_by || "")}`,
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

  const id = assertSafePathSegment(`${board.ticket_prefix}-${board.next_seq}`, "ticket id");
  board.next_seq += 1;
  saveBoard(enc, board);

  const defaultCol = board.columns[0] || DEFAULT_BOARD_COLUMNS[0];
  const chosenCol = board.columns.find(c => c.id === input.column || c.title.toLowerCase() === String(input.column || "").toLowerCase()) || defaultCol;
  const now = new Date().toISOString();

  const resolvedHarness = input.harness ? normalizeHarness(input.harness, { fallback: String(input.harness || "").trim() }) : "";
  const resolvedInitiatedBy = normalizeHarness(input.initiated_by || resolvedHarness || "", { fallback: "" });

  const validDepts = new Set(["orchestration", "design-house", "software-house"]);
  const validSignoffs = new Set(["not_required", "pending", "approved"]);
  const validChannels = new Set(["unit", "integration", "cli", "curl", "django", "ui_screenshot"]);
  const rawDept = String(input.department || "").trim().toLowerCase();
  const department = validDepts.has(rawDept) ? rawDept : "";
  const rawSignoff = String(input.design_signoff || "").trim().toLowerCase();
  const designSignoff = validSignoffs.has(rawSignoff) ? rawSignoff : "not_required";
  const isAtdd = Boolean(input.atdd);
  const rawClarify = String(input.clarification_status || (isAtdd ? "needs_questions" : "clear")).trim().toLowerCase();
  const clarificationStatus = ["needs_questions", "clear"].includes(rawClarify) ? rawClarify : "clear";
  const clarifications = input.clarifications && typeof input.clarifications === "object"
    ? {
        why: redactSecrets(String(input.clarifications.why || "").trim()),
        boundaries: redactSecrets(String(input.clarifications.boundaries || "").trim()),
        edge_cases: redactSecrets(String(input.clarifications.edge_cases || "").trim())
      }
    : { why: "", boundaries: "", edge_cases: "" };
  const proofChannels = Array.isArray(input.proof_channels)
    ? input.proof_channels.map(c => String(c || "").trim().toLowerCase()).filter(c => validChannels.has(c))
    : [];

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
    department,
    design_signoff: designSignoff,
    clarification_status: clarificationStatus,
    clarifications,
    test_contract: Array.isArray(input.test_contract) ? input.test_contract : [],
    test_contract_approved: input.test_contract_approved !== undefined ? Boolean(input.test_contract_approved) : !isAtdd,
    tdd_red_verified: input.tdd_red_verified !== undefined ? Boolean(input.tdd_red_verified) : !isAtdd,
    tdd_red_log: redactSecrets(String(input.tdd_red_log || "").trim()),
    proof_channels: proofChannels,
    external_ref: String(input.external_ref || "").trim(),
    repos: Array.isArray(input.repos) ? input.repos : [],
    worktree: String(input.worktree || "").trim(),
    harness: resolvedHarness,
    initiated_by: resolvedInitiatedBy,
    proof_slug: String(input.proof_slug || "").trim(),
    acceptance: Array.isArray(input.acceptance) ? input.acceptance : [],
    created_at: now,
    updated_at: now
  };

  idx.tickets.push(ticket);
  writeJson(idxPath, idx);
  fs.writeFileSync(path.join(dir, "tickets", `${id}.md`), renderTicketMarkdown(ticket), "utf8");
  invalidateStalledCache();
  return ticket;
}

export function updateTicket(enclaveName, ticketId, patch) {
  const safeTicketId = assertSafePathSegment(ticketId, "ticket id");
  const enc = enclaveName && enclaveName !== "unbound" ? enclaveName : "default";
  const dir = ensureEnclaveScaffold(enc);
  const board = getBoard(enc);
  const idxPath = path.join(dir, "tickets", "index.json");
  const idx = readJsonSafe(idxPath, { version: "6.0", enclave: enc, tickets: [] });

  const ticket = (idx.tickets || []).find(t => t.id.toUpperCase() === safeTicketId.toUpperCase());
  if (!ticket) throw new Error(`Ticket '${ticketId}' not found in enclave '${enc}'.`);

  const prevStage = ticket.stage;
  if (patch.department !== undefined) {
    const rawDept = String(patch.department || "").trim().toLowerCase();
    ticket.department = ["orchestration", "design-house", "software-house"].includes(rawDept) ? rawDept : "";
  }
  if (patch.design_signoff !== undefined) {
    const rawSo = String(patch.design_signoff || "").trim().toLowerCase();
    if (["not_required", "pending", "approved"].includes(rawSo)) ticket.design_signoff = rawSo;
  }
  if (patch.clarification_status !== undefined) {
    const rawCs = String(patch.clarification_status || "").trim().toLowerCase();
    if (["needs_questions", "clear"].includes(rawCs)) ticket.clarification_status = rawCs;
  }
  if (patch.clarifications && typeof patch.clarifications === "object") {
    const prev = ticket.clarifications || { why: "", boundaries: "", edge_cases: "" };
    ticket.clarifications = {
      why: patch.clarifications.why !== undefined ? redactSecrets(String(patch.clarifications.why).trim()) : prev.why,
      boundaries: patch.clarifications.boundaries !== undefined ? redactSecrets(String(patch.clarifications.boundaries).trim()) : prev.boundaries,
      edge_cases: patch.clarifications.edge_cases !== undefined ? redactSecrets(String(patch.clarifications.edge_cases).trim()) : prev.edge_cases
    };
  }
  if (Array.isArray(patch.test_contract)) ticket.test_contract = patch.test_contract;
  if (patch.test_contract_approved !== undefined) ticket.test_contract_approved = Boolean(patch.test_contract_approved);
  if (patch.tdd_red_verified !== undefined) ticket.tdd_red_verified = Boolean(patch.tdd_red_verified);
  if (patch.tdd_red_log !== undefined) ticket.tdd_red_log = redactSecrets(String(patch.tdd_red_log || "").trim());
  if (Array.isArray(patch.proof_channels)) {
    const validChannels = new Set(["unit", "integration", "cli", "curl", "django", "ui_screenshot"]);
    ticket.proof_channels = patch.proof_channels.map(c => String(c || "").trim().toLowerCase()).filter(c => validChannels.has(c));
  }
  for (const field of ["title", "description", "priority", "type", "external_ref", "worktree", "harness", "initiated_by", "proof_slug"]) {
    if (patch[field] !== undefined) ticket[field] = String(patch[field]).trim();
  }

  if (patch.column) {
    const col = board.columns.find(
      c => c.id === patch.column || c.title.toLowerCase() === String(patch.column).toLowerCase() || c.stage === patch.column
    );
    if (!col) throw new Error(`Column '${patch.column}' not found on board.`);
    const gatedStages = new Set(["active", "gate", "done"]);
    if (!patch.force) {
      if (ticket.clarification_status === "needs_questions" && gatedStages.has(col.stage)) {
        throw new Error(`Gate 0: Socratic clarification required before advancing '${ticket.id}' to '${col.title}'. Run 'loopcraft ticket clarify ${ticket.id}'.`);
      }
      if (ticket.test_contract_approved === false && gatedStages.has(col.stage)) {
        throw new Error(`Gate 1: Plain-English test contract approval required before advancing '${ticket.id}' to '${col.title}'.`);
      }
      if (ticket.tdd_red_verified === false && (col.stage === "gate" || col.stage === "done")) {
        throw new Error(`Gate 2: Failing pre-implementation red-check (tdd_red_verified) required before advancing '${ticket.id}' to '${col.title}'.`);
      }
      if (col.stage === "done" && Array.isArray(ticket.proof_channels) && ticket.proof_channels.length > 0) {
        if (!ticket.proof_slug) {
          throw new Error(`Gate 3: proof_slug and verified proof_channels (${ticket.proof_channels.join(", ")}) required before marking '${ticket.id}' Done.`);
        }
        const wsEnc = resolveEnclaveWorkspace(enc, process.cwd());
        const baseRepo = canonicalPath(wsEnc.workspace_path || ticket.repos?.[0] || process.cwd());
        const safeSlug = assertSafePathSegment(ticket.proof_slug, "proof slug");
        const manifestPath = path.join(baseRepo, ".loop", "artifacts", `proof-${safeSlug}`, "manifest.json");
        const manifest = readJsonSafe(manifestPath, null);
        if (!manifest || manifest.proof_channels_ok !== true) {
          const missing = Array.isArray(manifest?.missing_channels) && manifest.missing_channels.length
            ? manifest.missing_channels
            : ticket.proof_channels;
          throw new Error(`Gate 3: Multi-modal proof_channels missing (${missing.join(", ")}) in proof-${safeSlug}. Run proof.py with required artifacts.`);
        }
      }
      if (
        ticket.department === "software-house" &&
        ticket.design_signoff === "pending" &&
        gatedStages.has(col.stage)
      ) {
        throw new Error(`Design sign-off required before advancing software-house ticket '${ticket.id}' to '${col.title}'. Approve design_signoff first.`);
      }
    }
    ticket.column = col.id;
    ticket.column_title = col.title;
    ticket.stage = col.stage;
  }

  if (Array.isArray(patch.repos)) ticket.repos = patch.repos;
  if (Array.isArray(patch.acceptance)) ticket.acceptance = patch.acceptance;
  ticket.updated_at = new Date().toISOString();

  writeJson(idxPath, idx);
  fs.writeFileSync(path.join(dir, "tickets", `${ticket.id}.md`), renderTicketMarkdown(ticket), "utf8");

  if (prevStage !== "done" && ticket.stage === "done") {
    if (!patch.skipDistill) {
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
    try {
      const doneHarness = ticket.harness || ticket.initiated_by || detectInitiatingHarness(process.env, [], "cli");
      appendEnclaveHistory(enc, {
        event: "ticket_completed",
        ticket_id: ticket.id,
        title: ticket.title,
        type: ticket.type,
        priority: ticket.priority,
        harness: ticket.harness || "",
        initiated_by: ticket.initiated_by || ticket.harness || "",
        repos: ticket.repos || [],
        proof_slug: ticket.proof_slug || "",
        worktree: ticket.worktree || ""
      });
      recordTelemetryEvent({
        kind: "ticket_completed",
        enclave: enc,
        harness: doneHarness,
        initiated_by: ticket.initiated_by || doneHarness,
        repo: (ticket.repos || [])[0] || "",
        summary: `Completed ${ticket.id}: ${ticket.title}`,
        ticket_id: ticket.id
      });
    } catch {}
  }
  invalidateStalledCache();

  return ticket;
}

export function deleteTicket(enclaveName, ticketId) {
  const safeTicketId = assertSafePathSegment(ticketId, "ticket id");
  const enc = enclaveName && enclaveName !== "unbound" ? enclaveName : "default";
  const dir = ensureEnclaveScaffold(enc);
  const idxPath = path.join(dir, "tickets", "index.json");
  const idx = readJsonSafe(idxPath, { version: "6.0", enclave: enc, tickets: [] });
  const before = idx.tickets.length;
  idx.tickets = idx.tickets.filter(t => t.id.toUpperCase() !== safeTicketId.toUpperCase());
  if (idx.tickets.length === before) throw new Error(`Ticket '${safeTicketId}' not found.`);
  writeJson(idxPath, idx);
  const md = path.join(dir, "tickets", `${safeTicketId.toUpperCase()}.md`);
  if (fs.existsSync(md)) fs.unlinkSync(md);
  invalidateStalledCache();
  return { deleted: safeTicketId.toUpperCase() };
}

// ── Install State Manifest (~/.loopcraft/.installed.json) ───────────────────
export const USER_SCHEMA_VERSION = 1;

export function getOsVersion() {
  const pkg = readJsonSafe(path.join(PKG_ROOT, "package.json"), { version: "6.1.0" });
  return String(pkg.version || "6.1.0");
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
export function probeEnvironment(env = process.env, argv = process.argv) {
  const h = env.HOME || getHome();
  const detectedHost = detectInitiatingHarness(env, argv, "");
  const initiatingHarness = HARNESS_META[detectedHost] ? detectedHost : "unknown";
  const harnessProfile = loadHarnessProfile();
  const runtimes = Object.values(HARNESS_SPECS).map(spec => {
    const customBin = harnessProfile.custom_paths?.[spec.id] || null;
    const binPath = customBin ? resolveBin(customBin, env) : resolveBin(spec.bin, env);
    const binFound = Boolean(binPath);
    const version = binFound ? getBinVersion(binPath, env) : null;
    const configDir = path.join(h, ...spec.config_rel);
    const fallbackConfigDir = spec.fallback_config_rel ? path.join(h, ...spec.fallback_config_rel) : null;
    const configExists = fs.existsSync(configDir) || Boolean(fallbackConfigDir && fs.existsSync(fallbackConfigDir));
    const agentDir = path.join(h, ...spec.agent_rel);
    const ok = binFound || configExists;
    const primary = initiatingHarness === spec.id || (initiatingHarness === "unknown" && harnessProfile.primary_harness === spec.id);
    return {
      id: spec.id,
      name: spec.name,
      bin: spec.bin,
      ok,
      primary,
      bin_found: binFound,
      bin_path: binPath,
      version,
      config_dir: configDir,
      config_exists: configExists,
      agent_dir: agentDir,
      headless_supported: spec.headless_supported,
      headless_cmd: spec.headless_cmd,
      auth_mode: "delegated-cli"
    };
  }).sort((a, b) => Number(b.primary) - Number(a.primary));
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
    initiating_harness: initiatingHarness,
    initiating_harness_label: getHarnessMeta(initiatingHarness).label,
    auth_mode: "delegated-cli",
    harness_profile: harnessProfile,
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

// ── Cross-Harness Session CV Handoff & Secret Redaction ─────────────────────
const SECRET_KEY_ASSIGN_RE = /\b([A-Za-z0-9_]*(?:api[_-]?key|secret|token|password|passwd|private[_-]?key|auth[_-]?token|client[_-]?secret|webhook[_-]?secret)[A-Za-z0-9_]*)\s*([=:])\s*(["']?)([^\s"'\r\n]+)\3/gi;
const PEM_BLOCK_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
const BEARER_RE = /(\bBearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi;
const KNOWN_TOKEN_RE = /\b(?:(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}|whsec_[A-Za-z0-9]{10,}|sk-(?:ant|proj)-[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{16,}|gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{8,})\b/g;

export function redactSecrets(input) {
  if (input === null || input === undefined) return "";
  return String(input)
    .replace(PEM_BLOCK_RE, "[REDACTED_PRIVATE_KEY]")
    .replace(BEARER_RE, "$1[REDACTED]")
    .replace(KNOWN_TOKEN_RE, "[REDACTED]")
    .replace(SECRET_KEY_ASSIGN_RE, "$1$2[REDACTED]");
}

function collectGitHandoffState(repoDir) {
  const baseRepo = canonicalPath(repoDir || process.cwd());
  const runGit = (args) => {
    const res = spawnSync("git", args, { cwd: baseRepo, encoding: "utf8", shell: false, timeout: 4000 });
    return res.status === 0 ? String(res.stdout || "").trim() : "";
  };
  if (runGit(["rev-parse", "--is-inside-work-tree"]) !== "true") {
    return { repo_dir: baseRepo, in_git_repo: false, branch: "", head_sha: "", status_lines: [], diff_stat: "", recent_commits: [] };
  }
  const branch = runGit(["rev-parse", "--abbrev-ref", "HEAD"]);
  const headSha = runGit(["rev-parse", "--short", "HEAD"]);
  const rawStatus = runGit(["status", "--short"]);
  const statusLines = rawStatus
    ? rawStatus.split(/\r?\n/).filter(Boolean).slice(0, 25).map(l => redactSecrets(l))
    : [];
  const diffStat = redactSecrets(runGit(["diff", "--stat", "HEAD"]));
  const rawLog = runGit(["log", "-n", "5", "--oneline"]);
  const recentCommits = rawLog
    ? rawLog.split(/\r?\n/).filter(Boolean).slice(0, 5).map(l => redactSecrets(l))
    : [];
  return {
    repo_dir: baseRepo,
    in_git_repo: true,
    branch: redactSecrets(branch),
    head_sha: redactSecrets(headSha),
    status_lines: statusLines,
    diff_stat: diffStat,
    recent_commits: recentCommits
  };
}

export function buildHandoffResumePrompt(snapshot, targetHarness = "") {
  const target = normalizeHarness(targetHarness, { fallback: "" });
  const targetLabel = target && HARNESS_META[target] ? HARNESS_META[target].label : "next harness";
  const ticketLine = (snapshot.open_tickets || []).length
    ? snapshot.open_tickets.slice(0, 5).map(t => `${t.id} [${t.stage}] ${t.title}`).join("; ")
    : "none";
  const decisionsLine = (snapshot.decisions || []).length
    ? snapshot.decisions.slice(0, 5).join(" | ")
    : "none";
  const blockersLine = (snapshot.blockers || []).length
    ? snapshot.blockers.join("; ")
    : "none";
  const nextLine = (snapshot.next_steps || []).length
    ? snapshot.next_steps.join("; ")
    : "Review active ticket and run loopcraft context";
  const gitBranch = snapshot.git?.in_git_repo
    ? `${snapshot.git.branch}@${snapshot.git.head_sha} (${(snapshot.git.status_lines || []).length} dirty paths)`
    : snapshot.repo_dir;

  return redactSecrets([
    `Resume LoopCraft enclave '${snapshot.enclave}' in ${targetLabel} (handed off from ${snapshot.source_harness_label || snapshot.source_harness}).`,
    `Repo / Git: ${gitBranch}`,
    `Open Tickets: ${ticketLine}`,
    `Recent Decisions: ${decisionsLine}`,
    `Active Blockers: ${blockersLine}`,
    `Next Steps: ${nextLine}`,
    snapshot.note ? `Notes: ${snapshot.note}` : "",
    `Start by reading ~/.loopcraft/user/enclaves/${snapshot.enclave}/handoff.md and decisions.md.`
  ].filter(Boolean).join("\n"));
}

export function renderHandoffMarkdown(snapshot, targetHarness = "") {
  const git = snapshot.git || {};
  const tickets = snapshot.open_tickets || [];
  const decisions = snapshot.decisions || [];
  const sessions = snapshot.recent_sessions || [];
  const blockers = snapshot.blockers || [];
  const nextSteps = snapshot.next_steps || [];
  const resumePrompt = buildHandoffResumePrompt(snapshot, targetHarness);

  const lines = [
    `# LoopCraft Session CV Handoff — Enclave: ${snapshot.enclave}`,
    `- **Generated At:** ${snapshot.created_at}`,
    `- **Source Harness:** ${snapshot.source_harness_label || snapshot.source_harness}`,
    `- **Repo:** ${snapshot.repo_dir}`,
    git.in_git_repo ? `- **Git:** \`${git.branch}\` @ \`${git.head_sha}\`` : `- **Git:** not a git repository`,
    "",
    "## Active & Open Tickets",
    ...(tickets.length
      ? tickets.map(t => `- **${t.id}** [${t.column} / ${t.stage}${t.priority ? ` · ${t.priority}` : ""}] ${t.title}${t.proof_slug ? ` (proof: ${t.proof_slug})` : ""}`)
      : ["- None"]),
    "",
    "## Architectural Decisions (decisions.md)",
    ...(decisions.length ? decisions.map(d => `- ${d}`) : ["- None recorded yet"]),
    "",
    "## Git Workspace & Recent Commits",
    ...(git.status_lines?.length ? ["**Working Tree:**", ...git.status_lines.map(l => `- \`${l}\``)] : ["**Working Tree:** clean"]),
    ...(git.diff_stat ? ["", "**Diff Stat:**", "```", git.diff_stat, "```"] : []),
    ...(git.recent_commits?.length ? ["", "**Recent Commits:**", ...git.recent_commits.map(c => `- \`${c}\``)] : []),
    "",
    "## Recent Session CV",
    ...(sessions.length
      ? sessions.map(s => `- [${s.status}] ${s.harness_label || s.harness}: ${s.summary}${(s.touched_files || []).length ? ` (${s.touched_files.slice(0, 4).join(", ")})` : ""}`)
      : ["- No recent sessions recorded"]),
    "",
    "## Active Blockers & Next Steps",
    ...(blockers.length ? blockers.map(b => `- **Blocker:** ${b}`) : ["- **Blockers:** None"]),
    ...(nextSteps.length ? nextSteps.map(n => `- **Next:** ${n}`) : []),
    ...(snapshot.note ? [`- **Note:** ${snapshot.note}`] : []),
    "",
    "## Portable Resume Prompt",
    "```text",
    resumePrompt,
    "```",
    ""
  ];
  return redactSecrets(lines.join("\n"));
}

export function loadLatestHandoff(enclave = "default") {
  const enc = assertSafePathSegment(enclave && enclave !== "unbound" ? enclave : "default", "enclave name");
  const dir = getEnclaveDir(enc);
  const jsonPath = path.join(dir, "handoff.json");
  const mdPath = path.join(dir, "handoff.md");
  const snapshot = readJsonSafe(jsonPath, null);
  if (!snapshot || typeof snapshot !== "object") return null;
  const markdown = fs.existsSync(mdPath) ? redactSecrets(fs.readFileSync(mdPath, "utf8")) : renderHandoffMarkdown(snapshot);
  return {
    ...snapshot,
    handoff_json_path: jsonPath,
    handoff_md_path: mdPath,
    markdown
  };
}

export function generateHandoffSnapshot({
  enclave = "default",
  ticketId = "",
  repoDir = process.cwd(),
  sourceHarness = "",
  note = "",
  blockers = [],
  nextSteps = [],
  exportSlug = ""
} = {}) {
  const enc = assertSafePathSegment(enclave && enclave !== "unbound" ? enclave : "default", "enclave name");
  const encDir = ensureEnclaveScaffold(enc);
  const ws = resolveEnclaveWorkspace(enc, repoDir);
  const baseRepo = canonicalPath(repoDir || ws.workspace_path || process.cwd());
  const detectedHarness = normalizeHarness(sourceHarness, { fallback: "" }) || detectInitiatingHarness(process.env, process.argv, "cli");
  const harnessId = HARNESS_META[detectedHarness] ? detectedHarness : "cli";

  const decPath = path.join(encDir, "decisions.md");
  const decRaw = fs.existsSync(decPath) ? redactSecrets(fs.readFileSync(decPath, "utf8")) : "";
  const decisions = decRaw
    .split(/\r?\n/)
    .filter(l => /^##\s+/.test(l))
    .map(l => redactSecrets(l.replace(/^##\s+/, "").trim()))
    .slice(-8);

  const stageOrder = { active: 0, gate: 1, ready: 2, backlog: 3 };
  const openTickets = listTickets(enc)
    .filter(t => t.stage !== "done" || (ticketId && t.id === ticketId.toUpperCase()))
    .sort((a, b) => (stageOrder[a.stage] ?? 9) - (stageOrder[b.stage] ?? 9))
    .slice(0, 12)
    .map(t => ({
      id: t.id,
      title: redactSecrets(t.title),
      column: t.column,
      stage: t.stage,
      priority: t.priority,
      worktree: redactSecrets(t.worktree || ""),
      proof_slug: redactSecrets(t.proof_slug || "")
    }));

  const recentSessions = listSessions({ enclave: enc, limit: 5 }).map(s => ({
    id: s.id,
    harness: s.harness,
    harness_label: s.harness_label || getHarnessMeta(s.harness).label,
    status: s.status,
    summary: redactSecrets(s.summary || ""),
    touched_files: (s.touched_files || []).slice(0, 6).map(f => redactSecrets(f)),
    last_event_at: s.last_event_at || s.started_at
  }));

  const cleanList = (arr) => (Array.isArray(arr) ? arr : [arr])
    .map(v => redactSecrets(String(v || "").trim()))
    .filter(Boolean);

  const gitState = collectGitHandoffState(baseRepo);
  const snapshot = {
    version: getOsVersion(),
    enclave: enc,
    created_at: new Date().toISOString(),
    source_harness: harnessId,
    source_harness_label: getHarnessMeta(harnessId).label,
    repo_dir: baseRepo,
    focus_ticket: ticketId ? String(ticketId).trim().toUpperCase() : null,
    git: gitState,
    open_tickets: openTickets,
    decisions,
    recent_sessions: recentSessions,
    blockers: cleanList(blockers),
    next_steps: cleanList(nextSteps),
    note: redactSecrets(String(note || "").trim())
  };

  snapshot.resume_prompt = buildHandoffResumePrompt(snapshot);
  const markdown = renderHandoffMarkdown(snapshot);

  const jsonPath = path.join(encDir, "handoff.json");
  const mdPath = path.join(encDir, "handoff.md");
  writeJson(jsonPath, snapshot);
  fs.writeFileSync(mdPath, markdown, "utf8");

  let exportPath = null;
  if (exportSlug) {
    const safeSlug = assertSafePathSegment(String(exportSlug).trim(), "export slug");
    const artifactsDir = path.join(baseRepo, ".loop", "artifacts");
    ensureDir(artifactsDir);
    exportPath = path.join(artifactsDir, `handoff-${safeSlug}.md`);
    fs.writeFileSync(exportPath, markdown, "utf8");
  }

  return {
    ...snapshot,
    handoff_json_path: jsonPath,
    handoff_md_path: mdPath,
    export_path: exportPath,
    markdown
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

// ── Mission Control Telemetry, Smart Brain, Stalled Projects & Smart Intake ─
export const HARNESS_META = {
  antigravity: { id: "antigravity", label: "Antigravity", color: "#BEF264", in_per_m: 1.25, out_per_m: 5.0 },
  claude: { id: "claude", label: "Claude Code", color: "#38BDF8", in_per_m: 3.0, out_per_m: 15.0 },
  gemini: { id: "gemini", label: "Gemini CLI", color: "#A78BFA", in_per_m: 1.25, out_per_m: 5.0 },
  codex: { id: "codex", label: "Codex CLI", color: "#FB923C", in_per_m: 2.5, out_per_m: 10.0 }
};

export const SOURCE_META = {
  ...HARNESS_META,
  ui: { id: "ui", label: "Control Plane UI", color: "#94A3B8", in_per_m: 0, out_per_m: 0 },
  cli: { id: "cli", label: "CLI", color: "#94A3B8", in_per_m: 0, out_per_m: 0 },
  unknown: { id: "unknown", label: "Unknown", color: "#64748B", in_per_m: 0, out_per_m: 0 }
};

export function normalizeHarness(raw, { fallback = "unknown" } = {}) {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return fallback;
  if (s.includes("claude")) return "claude";
  if (s.includes("antigravity") || s === "agy") return "antigravity";
  if (s.includes("codex") || s.includes("openai")) return "codex";
  if (s.includes("gemini")) return "gemini";
  if (s === "ui" || s.includes("control-plane") || s.includes("browser")) return "ui";
  if (s === "cli") return "cli";
  if (s === "unknown") return "unknown";
  return SOURCE_META[s] ? s : fallback;
}

export function getHarnessMeta(raw) {
  const id = normalizeHarness(raw, { fallback: "unknown" });
  return SOURCE_META[id] || SOURCE_META.unknown;
}

export function detectInitiatingHarness(env = process.env, argv = process.argv, callerHint = "") {
  const args = Array.isArray(argv) ? argv : [];
  for (let i = 0; i < args.length; i++) {
    const a = String(args[i] || "");
    if (a === "--harness" && i + 1 < args.length) {
      const norm = normalizeHarness(args[i + 1], { fallback: "" });
      if (norm) return norm;
    } else if (a.startsWith("--harness=")) {
      const norm = normalizeHarness(a.slice("--harness=".length), { fallback: "" });
      if (norm) return norm;
    } else if (a === "--runtime" && i + 1 < args.length && String(args[i + 1]).toLowerCase() !== "auto") {
      const norm = normalizeHarness(args[i + 1], { fallback: "" });
      if (norm) return norm;
    } else if (a.startsWith("--runtime=")) {
      const val = a.slice("--runtime=".length);
      if (val.toLowerCase() !== "auto") {
        const norm = normalizeHarness(val, { fallback: "" });
        if (norm) return norm;
      }
    }
  }
  const e = env || {};
  const override = e.LOOPCRAFT_HARNESS || e.LOOPCRAFT_INITIATED_BY;
  if (override) {
    const norm = normalizeHarness(override, { fallback: "" });
    if (norm) return norm;
  }
  const keys = Object.keys(e);
  if (e.CLAUDECODE || e.CLAUDE_CODE_ENTRYPOINT || e.CLAUDE_PROJECT_DIR || keys.some(k => /^CLAUDE_CODE_/i.test(k) && e[k])) {
    return "claude";
  }
  if (keys.some(k => /^(ANTIGRAVITY_|AGY_)/i.test(k) && e[k])) {
    return "antigravity";
  }
  if (e.OPENAI_CODEX || keys.some(k => /^CODEX_/i.test(k) && e[k])) {
    return "codex";
  }
  if (keys.some(k => /^GEMINI_/i.test(k) && e[k])) {
    return "gemini";
  }
  if (callerHint) {
    const norm = normalizeHarness(callerHint, { fallback: "" });
    if (norm) return norm;
  }
  return "unknown";
}

export function getTelemetryPath() {
  return path.join(getUserHome(), "telemetry.json");
}

export function loadTelemetry() {
  const doc = readJsonSafe(getTelemetryPath(), null);
  return {
    version: "6.0",
    updated_at: doc?.updated_at || null,
    events: Array.isArray(doc?.events) ? doc.events : [],
    sessions: Array.isArray(doc?.sessions) ? doc.sessions : []
  };
}

export function saveTelemetry(doc) {
  const safe = {
    version: "6.0",
    updated_at: new Date().toISOString(),
    events: (Array.isArray(doc.events) ? doc.events : []).slice(-500),
    sessions: (Array.isArray(doc.sessions) ? doc.sessions : [])
      .sort((a, b) => Date.parse(b.last_event_at || b.started_at || 0) - Date.parse(a.last_event_at || a.started_at || 0))
      .slice(0, 100)
  };
  writeJson(getTelemetryPath(), safe);
  return safe;
}

export function appendEnclaveHistory(enclaveName, entry) {
  const enc = enclaveName && enclaveName !== "unbound" ? enclaveName : "default";
  const dir = ensureEnclaveScaffold(enc);
  const histPath = path.join(dir, "history.jsonl");
  const record = {
    ts: new Date().toISOString(),
    enclave: enc,
    ...entry
  };
  fs.appendFileSync(histPath, JSON.stringify(record) + "\n", "utf8");
  return record;
}

export function listEnclaveHistory(enclaveName, limit = 25) {
  const enc = enclaveName && enclaveName !== "unbound" ? enclaveName : "default";
  const histPath = path.join(getEnclaveDir(enc), "history.jsonl");
  if (!fs.existsSync(histPath)) return [];
  try {
    const lines = fs.readFileSync(histPath, "utf8").split(/\r?\n/).filter(Boolean);
    const items = [];
    for (let i = lines.length - 1; i >= 0 && items.length < limit; i--) {
      try {
        items.push(JSON.parse(lines[i]));
      } catch {}
    }
    return items;
  } catch {
    return [];
  }
}

export const DEFAULT_RATES = {
  version: "6.1",
  harnesses: {
    claude:      { billing_mode: "subscription", default_model: "claude-sonnet-4-5", in_per_m: 3.0,  out_per_m: 15.0, cache_read_per_m: 0.30 },
    antigravity: { billing_mode: "subscription", default_model: "gemini-2.5-pro",    in_per_m: 1.25, out_per_m: 10.0, cache_read_per_m: 0.31 },
    gemini:      { billing_mode: "api_est",      default_model: "gemini-2.5-pro",    in_per_m: 1.25, out_per_m: 10.0, cache_read_per_m: 0.31 },
    codex:       { billing_mode: "api_est",      default_model: "gpt-5-codex",       in_per_m: 2.0,  out_per_m: 8.0,  cache_read_per_m: 0.50 }
  },
  models: {
    "claude-opus-4":     { in_per_m: 15.0, out_per_m: 75.0, cache_read_per_m: 1.50 },
    "claude-sonnet-4-5": { in_per_m: 3.0,  out_per_m: 15.0, cache_read_per_m: 0.30 },
    "gemini-2.5-pro":    { in_per_m: 1.25, out_per_m: 10.0, cache_read_per_m: 0.31 },
    "gemini-2.5-flash":  { in_per_m: 0.15, out_per_m: 0.60, cache_read_per_m: 0.0375 },
    "gpt-5-codex":       { in_per_m: 2.0,  out_per_m: 8.0,  cache_read_per_m: 0.50 }
  }
};

export function getRatesPath() {
  return path.join(getUserHome(), "rates.json");
}

export function loadRatesConfig() {
  const saved = readJsonSafe(getRatesPath(), null);
  if (!saved || typeof saved !== "object") return JSON.parse(JSON.stringify(DEFAULT_RATES));
  return {
    version: saved.version || DEFAULT_RATES.version,
    harnesses: { ...DEFAULT_RATES.harnesses, ...(saved.harnesses || {}) },
    models: { ...DEFAULT_RATES.models, ...(saved.models || {}) }
  };
}

export function saveRatesConfig(cfg = {}) {
  const merged = {
    version: "6.1",
    harnesses: { ...DEFAULT_RATES.harnesses, ...(cfg.harnesses || {}) },
    models: { ...DEFAULT_RATES.models, ...(cfg.models || {}) }
  };
  writeJson(getRatesPath(), merged);
  return merged;
}

export function estimateTokenUsd(harnessId, tokensIn, tokensOut, tokensSaved, { model = "", cacheReadTokens = 0 } = {}) {
  const hId = normalizeHarness(harnessId);
  const rates = loadRatesConfig();
  const hRate = rates.harnesses?.[hId] || getHarnessMeta(hId);
  const modelKey = String(model || "").trim();
  const mRate = modelKey && rates.models?.[modelKey] ? rates.models[modelKey] : null;
  const inRate = Number((mRate || hRate).in_per_m ?? getHarnessMeta(hId).in_per_m) || 0;
  const outRate = Number((mRate || hRate).out_per_m ?? getHarnessMeta(hId).out_per_m) || 0;
  const cacheRate = Number((mRate || hRate).cache_read_per_m ?? 0) || 0;

  const costUsd = ((tokensIn / 1_000_000) * inRate)
    + ((tokensOut / 1_000_000) * outRate)
    + ((cacheReadTokens / 1_000_000) * cacheRate);
  const blendedRate = (inRate * 0.75) + (outRate * 0.25);
  const savingsUsd = (tokensSaved / 1_000_000) * blendedRate;
  return {
    cost_usd: Number(costUsd.toFixed(4)),
    savings_usd: Number(savingsUsd.toFixed(4)),
    model: modelKey || hRate.default_model || "",
    billing_mode: hRate.billing_mode || "api_est"
  };
}

function sanitizeTouchedFiles(files) {
  if (!Array.isArray(files)) return [];
  const out = [];
  for (const raw of files) {
    const clean = String(raw || "").trim().replace(/\\/g, "/");
    if (!clean) continue;
    if (clean.includes("/.loop/") || clean.startsWith(".loop/") || clean.includes("/.git/")) continue;
    if (!out.includes(clean)) out.push(clean);
  }
  return out.slice(0, 24);
}

export function recordTelemetryEvent(payload = {}) {
  const doc = loadTelemetry();
  const ts = payload.ts && !Number.isNaN(Date.parse(payload.ts)) ? new Date(payload.ts).toISOString() : new Date().toISOString();
  const rawHarness = payload.harness || payload.runtime;
  const harness = rawHarness
    ? normalizeHarness(rawHarness)
    : detectInitiatingHarness(process.env, [], payload.initiated_by || payload.caller_hint || "cli");
  const initiatedBy = normalizeHarness(payload.initiated_by || harness, { fallback: harness });
  const enclave = payload.enclave && payload.enclave !== "unbound"
    ? String(payload.enclave)
    : (() => {
        if (payload.cwd) {
          const ws = resolveWorkspace(payload.cwd);
          if (ws.enclave && ws.enclave !== "unbound") return ws.enclave;
        }
        return loadWorkspaces().workspaces?.[0]?.enclave || "default";
      })();
  const cwd = payload.cwd ? canonicalPath(payload.cwd) : "";
  const repo = String(payload.repo || (cwd ? path.basename(cwd) : "") || enclave).trim();
  const tokensIn = Math.max(0, Number(payload.tokens_in ?? payload.input_tokens) || 0);
  const tokensOut = Math.max(0, Number(payload.tokens_out ?? payload.output_tokens) || 0);
  const cacheReadTokens = Math.max(0, Number(payload.cache_read_tokens) || 0);
  const tokensSaved = Math.max(0, Number(payload.tokens_saved) || 0);
  const durationMs = Math.max(0, Number(payload.duration_ms) || 0);
  const est = estimateTokenUsd(harness, tokensIn, tokensOut, tokensSaved, {
    model: payload.model || "",
    cacheReadTokens
  });
  const costUsd = typeof payload.cost_usd === "number" ? Number(payload.cost_usd.toFixed(4)) : est.cost_usd;
  const savingsUsd = typeof payload.savings_usd === "number" ? Number(payload.savings_usd.toFixed(4)) : est.savings_usd;
  const files = sanitizeTouchedFiles(payload.files || payload.touched_files || []);
  const kind = String(payload.kind || "tool");

  const event = {
    id: `ev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    ts,
    kind,
    harness,
    initiated_by: initiatedBy,
    enclave,
    repo,
    model: est.model,
    billing_mode: est.billing_mode,
    tokens_in: tokensIn,
    tokens_out: tokensOut,
    cache_read_tokens: cacheReadTokens,
    tokens_saved: tokensSaved,
    duration_ms: durationMs,
    cost_usd: costUsd,
    savings_usd: savingsUsd,
    files,
    summary: String(payload.summary || "").trim(),
    ticket_id: String(payload.ticket_id || "").trim()
  };
  doc.events.push(event);

  const isSessionEvent = !["intake", "ticket_completed"].includes(kind) || Boolean(payload.session_id) || files.length > 0;
  let session = null;

  if (isSessionEvent) {
    const sixHoursMs = 6 * 60 * 60 * 1000;
    const eventMs = Date.parse(ts);
    if (kind === "session_stop") {
      const targetCwd = cwd || "";
      for (const s of doc.sessions) {
        if (s.status === "completed") continue;
        const sCwd = s.cwd ? canonicalPath(s.cwd) : "";
        const matches =
          (payload.session_id && s.id === payload.session_id) ||
          (enclave && s.enclave === enclave) ||
          (repo && s.repo === repo) ||
          (targetCwd && sCwd && sCwd === targetCwd);
        if (matches) {
          s.status = "completed";
          s.last_event_at = ts;
          session = s;
        }
      }
    }
    if (!session && payload.session_id) {
      session = doc.sessions.find(s => s.id === payload.session_id) || null;
    }
    if (!session && kind !== "session_stop") {
      session = doc.sessions.find(s =>
        s.harness === harness &&
        s.enclave === enclave &&
        s.repo === repo &&
        s.status !== "completed" &&
        Math.abs(eventMs - Date.parse(s.last_event_at || s.started_at || ts)) < sixHoursMs
      ) || null;
    }

    if (!session) {
      session = {
        id: payload.session_id || `sess-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        harness,
        initiated_by: initiatedBy,
        enclave,
        repo,
        cwd,
        started_at: ts,
        last_event_at: ts,
        status: payload.status || (kind === "session_stop" ? "completed" : "active"),
        tool_calls: kind === "tool" ? 1 : 0,
        touched_files: [...files],
        tokens_in: tokensIn,
        tokens_out: tokensOut,
        tokens_saved: tokensSaved,
        cost_usd: costUsd,
        savings_usd: savingsUsd,
        summary: event.summary || (files.length ? `Edited ${path.basename(files[0])}` : `Active ${getHarnessMeta(harness).label} session in ${repo}`),
        suggest_ticket: false,
        suggested_title: "",
        ticket_id: event.ticket_id || ""
      };
      doc.sessions.push(session);
    } else if (kind !== "session_stop") {
      session.last_event_at = ts;
      if (!session.initiated_by) session.initiated_by = initiatedBy;
      if (cwd && !session.cwd) session.cwd = cwd;
      if (kind === "tool") session.tool_calls = (session.tool_calls || 0) + 1;
      session.tokens_in = (session.tokens_in || 0) + tokensIn;
      session.tokens_out = (session.tokens_out || 0) + tokensOut;
      session.tokens_saved = (session.tokens_saved || 0) + tokensSaved;
      session.cost_usd = Number(((session.cost_usd || 0) + costUsd).toFixed(4));
      session.savings_usd = Number(((session.savings_usd || 0) + savingsUsd).toFixed(4));
      for (const f of files) {
        if (!session.touched_files.includes(f) && session.touched_files.length < 24) {
          session.touched_files.push(f);
        }
      }
      if (event.summary) session.summary = event.summary;
      else if (session.touched_files.length) {
        const baseNames = session.touched_files.slice(0, 2).map(f => path.basename(f));
        session.summary = `Worked on ${baseNames.join(", ")}${session.touched_files.length > 2 ? ` +${session.touched_files.length - 2}` : ""}`;
      }
      if (payload.status) session.status = payload.status;
      if (event.ticket_id && !session.ticket_id) session.ticket_id = event.ticket_id;
    }

    if (session.touched_files.length > 0 && !session.ticket_id) {
      const activeMatch = listTickets(enclave).find(t =>
        t.stage === "active" && (!(t.repos || []).length || t.repos.includes(repo))
      );
      if (!activeMatch) {
        const topFiles = session.touched_files.slice(0, 2).map(f => path.basename(f)).join(", ");
        session.suggest_ticket = true;
        session.suggested_title = `Track ${repo} changes (${topFiles})`;
      } else {
        session.suggest_ticket = false;
      }
    } else if (session.ticket_id) {
      session.suggest_ticket = false;
    }
  }

  saveTelemetry(doc);
  return { event, session };
}

export function stopActiveSessions({ enclave = "", repo = "", cwd = "", harness = "", all = false, summary = "" } = {}) {
  const doc = loadTelemetry();
  const ts = new Date().toISOString();
  const cleanCwd = cwd ? canonicalPath(cwd) : "";
  const resolvedHarness = harness
    ? normalizeHarness(harness, { fallback: "cli" })
    : detectInitiatingHarness(process.env, [], "cli");

  let closedCount = 0;
  for (const s of doc.sessions) {
    if (s.status === "completed") continue;
    const sCwd = s.cwd ? canonicalPath(s.cwd) : "";
    const matches =
      all ||
      (enclave && s.enclave === enclave) ||
      (repo && s.repo === repo) ||
      (cleanCwd && sCwd && sCwd === cleanCwd);
    if (matches) {
      s.status = "completed";
      s.last_event_at = ts;
      if (!s.summary && summary) s.summary = summary;
      closedCount += 1;
    }
  }

  const event = {
    id: `ev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    ts,
    kind: "session_stop",
    harness: resolvedHarness,
    initiated_by: resolvedHarness,
    enclave: enclave || "default",
    repo: repo || (cleanCwd ? path.basename(cleanCwd) : "workspace"),
    tokens_in: 0,
    tokens_out: 0,
    tokens_saved: 0,
    cost_usd: 0,
    savings_usd: 0,
    files: [],
    summary: summary || `Stopped LoopCraft session (${closedCount} closed)`,
    ticket_id: ""
  };
  doc.events.push(event);
  saveTelemetry(doc);

  return {
    closed_count: closedCount,
    remaining_active: doc.sessions.filter(s => s.status !== "completed").length,
    event
  };
}

export function listSessions({ enclave = "", limit = 20 } = {}) {
  const doc = loadTelemetry();
  const encFilter = enclave && enclave !== "all" && enclave !== "unbound" ? enclave : "";
  return doc.sessions
    .filter(s => !encFilter || s.enclave === encFilter)
    .sort((a, b) => Date.parse(b.last_event_at || b.started_at || 0) - Date.parse(a.last_event_at || a.started_at || 0))
    .slice(0, limit);
}

export function promoteSessionToTicket(sessionId, overrides = {}) {
  const doc = loadTelemetry();
  const session = doc.sessions.find(s => s.id === sessionId);
  if (!session) {
    const err = new Error(`Session '${sessionId}' not found.`);
    err.statusCode = 404;
    throw err;
  }
  const enc = overrides.enclave || session.enclave || "default";
  if (session.ticket_id) {
    const existing = listTickets(enc).find(t => t.id === session.ticket_id);
    if (existing) {
      return { ticket: existing, session, already_promoted: true };
    }
  }

  const touched = session.touched_files || [];
  const defaultTitle = session.suggested_title || session.summary || `Session work in ${session.repo || enc}`;
  const title = String(overrides.title || defaultTitle).trim().slice(0, 120);
  const filesBlock = touched.length ? `\n\nTouched files:\n${touched.map(f => `- ${f}`).join("\n")}` : "";
  const description = String(
    overrides.description ||
    `Promoted from ${getHarnessMeta(session.harness).label} session (${session.id}) in \`${session.repo || enc}\`.${filesBlock}`
  ).trim();
  const board = getBoard(enc);
  const readyCol = board.columns.find(c => c.stage === "ready") || board.columns.find(c => c.stage === "backlog") || board.columns[0];

  const ticket = createTicket(enc, {
    title,
    description,
    column: overrides.column || readyCol.id,
    priority: overrides.priority || "P2",
    type: overrides.type || "feature",
    repos: Array.isArray(overrides.repos) ? overrides.repos : (session.repo ? [session.repo] : []),
    harness: overrides.harness || session.harness || "",
    initiated_by: overrides.initiated_by || session.initiated_by || session.harness || "",
    acceptance: [
      "Changes reviewed and scoped cleanly to the ticket",
      "Relevant tests / verification pass (exit 0)"
    ]
  });

  session.ticket_id = ticket.id;
  session.suggest_ticket = false;
  saveTelemetry(doc);

  appendEnclaveHistory(enc, {
    event: "session_promoted",
    session_id: session.id,
    ticket_id: ticket.id,
    title: ticket.title,
    harness: ticket.harness || session.harness,
    initiated_by: ticket.initiated_by || session.initiated_by || session.harness,
    files_count: touched.length
  });

  return { ticket, session, already_promoted: false };
}

export function smartIntakeTicket(rawText, { enclave = "", defaultHarness = "", initiatedBy = "" } = {}) {
  const cleanedRaw = String(rawText || "").trim();
  if (!cleanedRaw) throw new Error("Prompt text is required for Smart Intake.");

  const targetEnclave = enclave && enclave !== "unbound"
    ? enclave
    : (loadWorkspaces().workspaces?.[0]?.enclave || "default");

  let priority = "P2";
  if (/\b(p1|urgent|critical|asap|hotfix|prod|outage|crash|broken|blocker|security|vuln|cve)\b/i.test(cleanedRaw)) {
    priority = "P1";
  } else if (/\b(p3|minor|nit|chore|cleanup|docs|refactor|later|nice[- ]to[- ]have)\b/i.test(cleanedRaw)) {
    priority = "P3";
  }

  let type = "feature";
  if (/\b(security|auth|xss|csrf|sql|secret|vuln|cve|rls|idor|token leak|permission)\b/i.test(cleanedRaw)) {
    type = "security";
  } else if (/\b(fix|bug|broken|error|fail|crash|timeout|regression|issue|500|404)\b/i.test(cleanedRaw)) {
    type = "bug";
  } else if (/\b(chore|docs|lint|upgrade|deps|cleanup|ci|test|migrate)\b/i.test(cleanedRaw)) {
    type = "chore";
  }

  const resolvedInitiator = normalizeHarness(initiatedBy || defaultHarness || "", { fallback: "" }) || detectInitiatingHarness(process.env, [], "cli");
  let harness = defaultHarness ? normalizeHarness(defaultHarness, { fallback: "" }) : "";
  if (/\bclaude\b/i.test(cleanedRaw)) harness = "claude";
  else if (/\bgemini\b/i.test(cleanedRaw)) harness = "gemini";
  else if (/\bcodex\b/i.test(cleanedRaw)) harness = "codex";
  else if (/\bantigravity\b/i.test(cleanedRaw)) harness = "antigravity";
  if (!harness && HARNESS_META[resolvedInitiator]) harness = resolvedInitiator;

  const ws = resolveEnclaveWorkspace(targetEnclave, process.cwd());
  const topo = ws.workspace_path ? detectTopology(ws.workspace_path) : { repos: [] };
  const candidateRepos = [...new Set([...(topo.repos || []), ...(ws.commit_conventions?.known_scopes || [])])].filter(Boolean);
  const lower = cleanedRaw.toLowerCase();
  const matchedRepos = candidateRepos.filter(r => {
    const escaped = String(r).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|[^a-z0-9_-])${escaped}([^a-z0-9_-]|$)`, "i").test(lower);
  });

  const board = getBoard(targetEnclave);
  const startNow = priority === "P1" || /\b(now|today|start|ship|asap|ready|immediately)\b/i.test(cleanedRaw);
  const chosenCol = (startNow
    ? board.columns.find(c => c.stage === "ready")
    : board.columns.find(c => c.stage === "backlog"))
    || board.columns.find(c => c.stage === "backlog")
    || board.columns[0];

  let title = cleanedRaw
    .replace(/^(ticket|todo|task|create|add|intake)\s*:\s*/i, "")
    .replace(/\s*\(\s*p[123]\s*\)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (title.length > 0) title = title.charAt(0).toUpperCase() + title.slice(1);
  if (title.length > 96) title = title.slice(0, 93).trimEnd() + "…";

  const acceptanceByType = {
    bug: [
      "Root cause reproduced and eliminated with a targeted regression test",
      "Existing test suite & verification pass without regressions"
    ],
    security: [
      "Threat path verified closed and covered by negative test",
      "gitleaks and security checks pass with zero new findings"
    ],
    chore: [
      "Change cleanly scoped and documented if needed",
      "Full verification suite passes (exit 0)"
    ],
    feature: [
      "Implemented behavior meets acceptance scope end-to-end",
      "Automated tests and verification checks pass (exit 0)"
    ]
  };

  const ticket = createTicket(targetEnclave, {
    title,
    description: `Smart Intake request:\n> ${cleanedRaw}`,
    column: chosenCol.id,
    priority,
    type,
    repos: matchedRepos,
    harness,
    initiated_by: resolvedInitiator,
    acceptance: acceptanceByType[type] || acceptanceByType.feature
  });

  recordTelemetryEvent({
    kind: "intake",
    enclave: targetEnclave,
    harness: harness || resolvedInitiator,
    initiated_by: resolvedInitiator,
    repo: matchedRepos[0] || targetEnclave,
    summary: `Smart intake ${ticket.id}: ${ticket.title}`,
    ticket_id: ticket.id
  });

  appendEnclaveHistory(targetEnclave, {
    event: "intake_created",
    ticket_id: ticket.id,
    title: ticket.title,
    priority: ticket.priority,
    type: ticket.type,
    harness: ticket.harness,
    initiated_by: ticket.initiated_by,
    repos: ticket.repos
  });

  return {
    ticket,
    routing: {
      enclave: targetEnclave,
      column: ticket.column,
      column_title: ticket.column_title,
      priority: ticket.priority,
      type: ticket.type,
      repos: ticket.repos,
      harness: ticket.harness,
      initiated_by: ticket.initiated_by
    }
  };
}

const stalledCache = new Map();
export function invalidateStalledCache() {
  stalledCache.clear();
}

function inspectGitRepoActivity(repoPath) {
  const opts = { cwd: repoPath, encoding: "utf8", timeout: 1500 };
  const firstRes = spawnSync("git", ["log", "--reverse", "--format=%cI", "-n", "1"], opts);
  if (firstRes.status !== 0 || !(firstRes.stdout || "").trim()) return null;
  const firstCommitAt = firstRes.stdout.trim().split(/\r?\n/)[0].trim();

  const lastRes = spawnSync("git", ["log", "-1", "--format=%cI"], opts);
  const lastCommitAt = (lastRes.stdout || "").trim() || firstCommitAt;

  const countRes = spawnSync("git", ["rev-list", "--count", "HEAD"], opts);
  const commitCount = Math.max(1, Number((countRes.stdout || "1").trim()) || 1);

  const stRes = spawnSync("git", ["status", "--porcelain"], opts);
  const dirtyFiles = (stRes.stdout || "").split(/\r?\n/).filter(l => l.trim().length > 0).length;

  const firstMs = Date.parse(firstCommitAt);
  const lastMs = Date.parse(lastCommitAt);
  if (Number.isNaN(firstMs) || Number.isNaN(lastMs)) return null;

  const nowMs = Date.now();
  return {
    first_commit_at: firstCommitAt,
    last_commit_at: lastCommitAt,
    commit_count: commitCount,
    dirty_files: dirtyFiles,
    age_days: Math.max(0, Math.floor((nowMs - firstMs) / 86_400_000)),
    days_since_last_commit: Math.max(0, Math.floor((nowMs - lastMs) / 86_400_000))
  };
}

export function detectStalledProjects({ enclave = "", minAgeDays = 14, staleDays = 7, force = false } = {}) {
  const key = `${enclave || "*"}|${minAgeDays}|${staleDays}`;
  const noCache = force || process.env.LOOPCRAFT_NO_CACHE === "1";
  const cached = stalledCache.get(key);
  if (!noCache && cached && (Date.now() - cached.ts) < 30_000) {
    return cached.items;
  }

  const wsAll = loadWorkspaces().workspaces || [];
  const filteredWs = enclave && enclave !== "all" && enclave !== "unbound"
    ? wsAll.filter(w => w.enclave === enclave)
    : wsAll;

  const repoTargets = [];
  for (const ws of filteredWs) {
    if (!ws.path || !fs.existsSync(ws.path)) continue;
    const wsPath = canonicalPath(ws.path);
    if (fs.existsSync(path.join(wsPath, ".git"))) {
      repoTargets.push({ enclave: ws.enclave, repo: path.basename(wsPath), repo_path: wsPath, multi_repo: false });
    } else {
      try {
        for (const entry of fs.readdirSync(wsPath, { withFileTypes: true })) {
          if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === "node_modules") continue;
          const subPath = path.join(wsPath, entry.name);
          if (fs.existsSync(path.join(subPath, ".git"))) {
            repoTargets.push({ enclave: ws.enclave, repo: entry.name, repo_path: subPath, multi_repo: true });
          }
          if (repoTargets.length >= 12) break;
        }
      } catch {}
    }
    if (repoTargets.length >= 12) break;
  }

  const nudges = [];
  for (const target of repoTargets) {
    const gitInfo = inspectGitRepoActivity(target.repo_path);
    if (!gitInfo) continue;

    const encTickets = listTickets(target.enclave);
    const matchingTickets = target.multi_repo
      ? encTickets.filter(t => !(t.repos || []).length || (t.repos || []).includes(target.repo))
      : encTickets;
    const doneTickets = matchingTickets.filter(t => t.stage === "done").length;
    const openTickets = matchingTickets.filter(t => t.stage !== "done").length;
    const totalTickets = matchingTickets.length;
    const completionPct = totalTickets ? Math.round((doneTickets / totalTickets) * 100) : 0;

    const oldEnough = gitInfo.age_days >= minAgeDays;
    const slowUnshipped = gitInfo.days_since_last_commit >= staleDays &&
      (doneTickets === 0 || openTickets > 0 || gitInfo.dirty_files > 0 || gitInfo.commit_count <= 20);
    const slowIncomplete = openTickets > 0 && completionPct < 50 &&
      gitInfo.days_since_last_commit >= Math.floor(staleDays / 2);

    if (!oldEnough || (!slowUnshipped && !slowIncomplete)) continue;

    const details = [`First commit ${gitInfo.age_days}d ago`, `idle ${gitInfo.days_since_last_commit}d`];
    if (openTickets > 0) details.push(`${openTickets} open ticket${openTickets === 1 ? "" : "s"}`);
    else if (doneTickets === 0) details.push("0 shipped tickets");
    if (gitInfo.dirty_files > 0) details.push(`${gitInfo.dirty_files} uncommitted file${gitInfo.dirty_files === 1 ? "" : "s"}`);

    const urgencyScore = gitInfo.days_since_last_commit * 2 + (openTickets * 5) + (gitInfo.dirty_files * 3) + Math.min(gitInfo.age_days, 60);
    nudges.push({
      enclave: target.enclave,
      repo: target.repo,
      repo_path: target.repo_path,
      first_commit_at: gitInfo.first_commit_at,
      last_commit_at: gitInfo.last_commit_at,
      age_days: gitInfo.age_days,
      days_since_last_commit: gitInfo.days_since_last_commit,
      commit_count: gitInfo.commit_count,
      dirty_files: gitInfo.dirty_files,
      open_tickets: openTickets,
      done_tickets: doneTickets,
      completion_pct: completionPct,
      urgency_score: urgencyScore,
      reason: details.join(" · "),
      suggested_ticket_title: `Ship & close remaining work in ${target.repo}`
    });
  }

  nudges.sort((a, b) => b.urgency_score - a.urgency_score);
  const result = nudges.slice(0, 6);
  stalledCache.set(key, { ts: Date.now(), items: result });
  return result;
}

export function computeDashboardMetrics(enclaveName = "", opts = {}) {
  const wsAll = loadWorkspaces().workspaces || [];
  const enc = enclaveName && enclaveName !== "unbound" ? enclaveName : (wsAll[0]?.enclave || "default");
  const telemetry = loadTelemetry();
  const board = getBoard(enc);
  const tickets = listTickets(enc);

  const stageCounts = { backlog: 0, ready: 0, active: 0, review: 0, done: 0 };
  for (const t of tickets) {
    if (t.stage === "done") stageCounts.done += 1;
    else if (t.stage === "gate" || t.stage === "review") stageCounts.review += 1;
    else if (t.stage === "active") stageCounts.active += 1;
    else if (t.stage === "ready") stageCounts.ready += 1;
    else stageCounts.backlog += 1;
  }
  const totalTickets = tickets.length;
  const completionRate = totalTickets ? Math.round((stageCounts.done / totalTickets) * 100) : 0;

  const columnCounts = (board.columns || []).map(c => ({
    id: c.id,
    title: c.title,
    stage: c.stage,
    count: tickets.filter(t => t.column === c.id).length
  }));

  const harnessBuckets = {};
  for (const id of Object.keys(HARNESS_META)) {
    const meta = HARNESS_META[id];
    harnessBuckets[id] = {
      id: meta.id,
      label: meta.label,
      color: meta.color,
      tokens_in: 0,
      tokens_out: 0,
      total_tokens: 0,
      tokens_saved: 0,
      spend_usd: 0,
      savings_usd: 0,
      sessions: 0,
      events: 0,
      share_pct: 0
    };
  }

  const dayMap = new Map();
  const today = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today.getTime() - i * 86_400_000);
    const iso = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString("en-US", { weekday: "short" });
    dayMap.set(iso, { date: iso, label, tokens: 0, tokens_saved: 0, spend_usd: 0, events: 0, completed_tickets: 0 });
  }

  const ratesCfg = loadRatesConfig();
  let totalIn = 0;
  let totalOut = 0;
  let totalCacheRead = 0;
  let totalSaved = 0;
  let totalSpend = 0;
  let totalSavings = 0;

  for (const hId of Object.keys(harnessBuckets)) {
    harnessBuckets[hId].billing_mode = ratesCfg.harnesses?.[hId]?.billing_mode || "api_est";
    harnessBuckets[hId].cache_read_tokens = 0;
    harnessBuckets[hId].duration_ms = 0;
  }

  for (const ev of telemetry.events) {
    const hId = normalizeHarness(ev.harness);
    const b = harnessBuckets[hId];
    const tIn = Number(ev.tokens_in) || 0;
    const tOut = Number(ev.tokens_out) || 0;
    const tCache = Number(ev.cache_read_tokens) || 0;
    const tSav = Number(ev.tokens_saved) || 0;
    const cUsd = Number(ev.cost_usd) || 0;
    const sUsd = Number(ev.savings_usd) || 0;
    const dMs = Number(ev.duration_ms) || 0;

    if (b) {
      b.tokens_in += tIn;
      b.tokens_out += tOut;
      b.cache_read_tokens += tCache;
      b.total_tokens += (tIn + tOut);
      b.tokens_saved += tSav;
      b.duration_ms += dMs;
      b.spend_usd = Number((b.spend_usd + cUsd).toFixed(4));
      b.savings_usd = Number((b.savings_usd + sUsd).toFixed(4));
      b.events += 1;
    }

    totalIn += tIn;
    totalOut += tOut;
    totalCacheRead += tCache;
    totalSaved += tSav;
    totalSpend += cUsd;
    totalSavings += sUsd;

    const dayKey = String(ev.ts || "").slice(0, 10);
    if (dayMap.has(dayKey)) {
      const bucket = dayMap.get(dayKey);
      bucket.tokens += (tIn + tOut);
      bucket.tokens_saved += tSav;
      bucket.spend_usd = Number((bucket.spend_usd + cUsd).toFixed(4));
      bucket.events += 1;
      if (ev.kind === "ticket_completed") bucket.completed_tickets += 1;
    }
  }

  for (const s of telemetry.sessions) {
    const hId = normalizeHarness(s.harness);
    if (harnessBuckets[hId]) harnessBuckets[hId].sessions += 1;
  }

  const grandTotalTokens = totalIn + totalOut;
  const byHarness = Object.values(harnessBuckets).map(b => ({
    ...b,
    share_pct: grandTotalTokens ? Math.round((b.total_tokens / grandTotalTokens) * 100) : 0
  }));

  const savingsPct = (grandTotalTokens + totalSaved) > 0
    ? Math.round((totalSaved / (grandTotalTokens + totalSaved)) * 100)
    : 0;

  const sessions = listSessions({ limit: 12 });
  const pendingSuggestions = sessions.filter(s => s.suggest_ticket && !s.ticket_id).length;
  const stalledProjects = detectStalledProjects({
    enclave: opts.scopeEnclave || "",
    minAgeDays: opts.minAgeDays ?? 14,
    staleDays: opts.staleDays ?? 7,
    force: Boolean(opts.force)
  });

  return {
    enclave: enc,
    tokens_spend: {
      total_tokens: grandTotalTokens,
      tokens_in: totalIn,
      tokens_out: totalOut,
      cache_read_tokens: totalCacheRead,
      tokens_saved: totalSaved,
      estimated_spend_usd: Number(totalSpend.toFixed(2)),
      estimated_savings_usd: Number(totalSavings.toFixed(2)),
      savings_pct: savingsPct,
      event_count: telemetry.events.length,
      active_sessions_count: telemetry.sessions.filter(s => s.status !== "completed").length,
      by_harness: byHarness,
      trend_7d: [...dayMap.values()]
    },
    board_flow: {
      ...stageCounts,
      in_flight: stageCounts.active + stageCounts.review,
      total: totalTickets,
      completion_rate: completionRate,
      columns: columnCounts,
      active_tickets: tickets
        .filter(t => t.stage === "active" || t.stage === "gate")
        .slice(0, 4)
        .map(t => ({ id: t.id, title: t.title, priority: t.priority, stage: t.stage, column_title: t.column_title, harness: t.harness || "", initiated_by: t.initiated_by || "" }))
    },
    sessions,
    stalled_projects: stalledProjects,
    recent_history: listEnclaveHistory(enc, 10),
    sensing: {
      active_enclave: enc,
      pending_ticket_suggestions: pendingSuggestions,
      total_sessions: telemetry.sessions.length
    }
  };
}

// ── Live Cross-Tool Brain Memory (decisions.md + design.md) ─────────────────
export function rememberBrainFact({ enclave = "default", tag = "note", text = "", sourceHarness = "" } = {}) {
  const enc = assertSafePathSegment(enclave && enclave !== "unbound" ? enclave : "default", "enclave name");
  const dir = ensureEnclaveScaffold(enc);
  const cleanTag = ["design", "arch", "blocker", "note"].includes(String(tag || "").trim().toLowerCase())
    ? String(tag).trim().toLowerCase()
    : "note";
  const scrubbed = redactSecrets(String(text || "").trim());
  if (!scrubbed) throw new Error("Fact text is required.");

  const targetFile = cleanTag === "design" ? "design.md" : "decisions.md";
  const filePath = path.join(dir, targetFile);
  const existing = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : "";
  const today = new Date().toISOString().slice(0, 10);
  const harnessLabel = normalizeHarness(sourceHarness, { fallback: "" }) || "cli";
  const line = `- [${today}] [${cleanTag}] (${harnessLabel}) ${scrubbed}`;

  if (existing.includes(scrubbed)) {
    return { ok: true, enclave: enc, tag: cleanTag, file: targetFile, path: filePath, added: false, entry: line };
  }
  const next = (existing.trimEnd() ? existing.trimEnd() + "\n" : "") + line + "\n";
  fs.writeFileSync(filePath, next, "utf8");
  return { ok: true, enclave: enc, tag: cleanTag, file: targetFile, path: filePath, added: true, entry: line };
}

export function searchBrainMemory({ enclave = "default", query = "" } = {}) {
  const enc = assertSafePathSegment(enclave && enclave !== "unbound" ? enclave : "default", "enclave name");
  const dir = ensureEnclaveScaffold(enc);
  const q = String(query || "").trim().toLowerCase();
  const files = ["decisions.md", "design.md", "glossary.md", "conventions.md"];
  const matches = [];
  for (const fname of files) {
    const fpath = path.join(dir, fname);
    if (!fs.existsSync(fpath)) continue;
    const lines = fs.readFileSync(fpath, "utf8").split(/\r?\n/);
    lines.forEach((line, idx) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("<!--")) return;
      if (!q || trimmed.toLowerCase().includes(q)) {
        matches.push({ file: fname, line: idx + 1, text: redactSecrets(trimmed) });
      }
    });
  }
  return { ok: true, enclave: enc, query, count: matches.length, matches: matches.slice(0, 40) };
}

// ── Central Skill Library & Per-Harness Toggles ─────────────────────────────
export function getUserSkillsDir() {
  return path.join(getUserHome(), "skills");
}

export function getUserSkillsConfigPath() {
  return path.join(getUserHome(), "skills-config.json");
}

function loadSkillsToggleConfig() {
  const doc = readJsonSafe(getUserSkillsConfigPath(), { toggles: {} });
  return doc && typeof doc.toggles === "object" ? doc : { toggles: {} };
}

export function listUserSkills() {
  const dir = getUserSkillsDir();
  ensureDir(dir);
  const cfg = loadSkillsToggleConfig();
  const entries = fs.readdirSync(dir, { withFileTypes: true })
    .filter(e => e.isFile() && e.name.endsWith(".md"))
    .sort((a, b) => a.name.localeCompare(b.name));

  return entries.map(e => {
    const name = e.name.slice(0, -3);
    const fullPath = path.join(dir, e.name);
    const content = redactSecrets(fs.readFileSync(fullPath, "utf8"));
    const firstNonHeading = content.split(/\r?\n/).map(l => l.trim()).find(l => l && !l.startsWith("#")) || "";
    const savedToggles = cfg.toggles?.[name] || {};
    const harnesses = {};
    for (const hId of Object.keys(HARNESS_SPECS)) {
      harnesses[hId] = savedToggles[hId] !== undefined ? Boolean(savedToggles[hId]) : true;
    }
    return {
      name,
      path: fullPath,
      description: firstNonHeading.slice(0, 140) || `User skill '${name}'`,
      harnesses,
      content
    };
  });
}

export function syncUserSkillsToHarnesses() {
  const skills = listUserSkills();
  const h = getHome();
  const targetMap = {
    antigravity: path.join(h, ".agents", "skills"),
    gemini: path.join(h, ".gemini", "config", "skills"),
    claude: path.join(h, ".claude", "skills"),
    codex: path.join(h, ".codex", "skills")
  };
  const synced = [];
  for (const sk of skills) {
    for (const [hId, rootDir] of Object.entries(targetMap)) {
      const skillDir = path.join(rootDir, `lc-user-${sk.name}`);
      if (sk.harnesses[hId]) {
        ensureDir(skillDir);
        fs.writeFileSync(path.join(skillDir, "SKILL.md"), sk.content, "utf8");
        synced.push({ skill: sk.name, harness: hId, action: "enabled", path: skillDir });
      } else if (fs.existsSync(skillDir)) {
        fs.rmSync(skillDir, { recursive: true, force: true });
        synced.push({ skill: sk.name, harness: hId, action: "disabled", path: skillDir });
      }
    }
  }
  return synced;
}

export function addUserSkill({ name, content = "", description = "" } = {}) {
  const safeName = assertSafePathSegment(String(name || "").trim().toLowerCase(), "skill name");
  const dir = getUserSkillsDir();
  ensureDir(dir);
  const body = redactSecrets(String(content || "").trim())
    || `# ${safeName}\n\n${redactSecrets(String(description || "Custom reusable LoopCraft workflow skill.").trim())}\n`;
  const filePath = path.join(dir, `${safeName}.md`);
  fs.writeFileSync(filePath, body.endsWith("\n") ? body : `${body}\n`, "utf8");

  const cfg = loadSkillsToggleConfig();
  if (!cfg.toggles[safeName]) {
    cfg.toggles[safeName] = { claude: true, gemini: true, antigravity: true, codex: true };
    writeJson(getUserSkillsConfigPath(), cfg);
  }
  syncUserSkillsToHarnesses();
  return listUserSkills().find(s => s.name === safeName);
}

export function toggleUserSkill({ name, harness = "all", enabled = true } = {}) {
  const safeName = assertSafePathSegment(String(name || "").trim().toLowerCase(), "skill name");
  const skillPath = path.join(getUserSkillsDir(), `${safeName}.md`);
  if (!fs.existsSync(skillPath)) throw new Error(`User skill '${safeName}' not found in ${getUserSkillsDir()}.`);

  const cfg = loadSkillsToggleConfig();
  const cur = cfg.toggles[safeName] || { claude: true, gemini: true, antigravity: true, codex: true };
  const hTarget = String(harness || "all").trim().toLowerCase();
  if (hTarget === "all") {
    for (const hId of Object.keys(HARNESS_SPECS)) cur[hId] = Boolean(enabled);
  } else if (HARNESS_SPECS[hTarget]) {
    cur[hTarget] = Boolean(enabled);
  } else {
    throw new Error(`Unknown harness '${harness}'. Expected claude, gemini, antigravity, codex, or all.`);
  }
  cfg.toggles[safeName] = cur;
  writeJson(getUserSkillsConfigPath(), cfg);
  syncUserSkillsToHarnesses();
  return listUserSkills().find(s => s.name === safeName);
}

// ── Department & Named Agent Profiles (~/.loopcraft/user/agents.json) ───────
export function getUserAgentsPath() {
  return path.join(getUserHome(), "agents.json");
}

export function loadUserAgents() {
  const doc = readJsonSafe(getUserAgentsPath(), { version: "6.1", agents: [] });
  return Array.isArray(doc?.agents) ? doc.agents : [];
}

export function createUserAgent({
  name,
  role = "Specialist Agent",
  department = "orchestration",
  preferred_harness = "claude",
  enabled_skills = [],
  signoff_required = false,
  instructions = ""
} = {}) {
  const safeName = assertSafePathSegment(String(name || "").trim().toLowerCase(), "agent name");
  const dept = ["orchestration", "design-house", "software-house"].includes(String(department || "").trim().toLowerCase())
    ? String(department).trim().toLowerCase()
    : "orchestration";
  const prefHarness = HARNESS_SPECS[String(preferred_harness || "").trim().toLowerCase()]
    ? String(preferred_harness).trim().toLowerCase()
    : "claude";
  const skillsList = Array.isArray(enabled_skills)
    ? enabled_skills.map(s => String(s || "").trim()).filter(Boolean)
    : [];

  const agents = loadUserAgents().filter(a => a.name !== safeName);
  const entry = {
    name: safeName,
    role: redactSecrets(String(role || "Specialist Agent").trim()),
    department: dept,
    preferred_harness: prefHarness,
    enabled_skills: skillsList,
    signoff_required: Boolean(signoff_required),
    instructions: redactSecrets(String(instructions || "").trim()),
    updated_at: new Date().toISOString()
  };
  agents.push(entry);
  writeJson(getUserAgentsPath(), { version: "6.1", agents });
  return entry;
}

// ── Local Spend & Run Ledger (.loop/spend.jsonl + budget.json) ───────────────
export function getSpendLedgerPath(repoDir = process.cwd()) {
  const baseRepo = canonicalPath(repoDir || process.cwd());
  return path.join(baseRepo, ".loop", "spend.jsonl");
}

export function getEnclaveBudgetPath(enclave = "default") {
  const enc = assertSafePathSegment(enclave && enclave !== "unbound" ? enclave : "default", "enclave name");
  return path.join(getEnclaveDir(enc), "budget.json");
}

export function setEnclaveBudget({ enclave = "default", cap_usd = 0, department_caps = {} } = {}) {
  const enc = assertSafePathSegment(enclave && enclave !== "unbound" ? enclave : "default", "enclave name");
  ensureEnclaveScaffold(enc);
  const capNum = Math.max(0, Number(cap_usd) || 0);
  const deptCaps = {};
  if (department_caps && typeof department_caps === "object") {
    for (const [k, v] of Object.entries(department_caps)) {
      if (["orchestration", "design-house", "software-house"].includes(k)) {
        deptCaps[k] = Math.max(0, Number(v) || 0);
      }
    }
  }
  const doc = { enclave: enc, cap_usd: Number(capNum.toFixed(4)), department_caps: deptCaps, updated_at: new Date().toISOString() };
  writeJson(getEnclaveBudgetPath(enc), doc);
  return doc;
}

export function getSpendStatus({ enclave = "default", repoDir = process.cwd() } = {}) {
  const enc = assertSafePathSegment(enclave && enclave !== "unbound" ? enclave : "default", "enclave name");
  const ws = resolveEnclaveWorkspace(enc, repoDir);
  const baseRepo = canonicalPath(repoDir || ws.workspace_path || process.cwd());
  const ledgerPath = getSpendLedgerPath(baseRepo);
  const budget = readJsonSafe(getEnclaveBudgetPath(enc), { enclave: enc, cap_usd: 0, department_caps: {} });

  const entries = [];
  if (fs.existsSync(ledgerPath)) {
    for (const line of fs.readFileSync(ledgerPath, "utf8").split(/\r?\n/)) {
      if (!line.trim()) continue;
      try { entries.push(JSON.parse(line)); } catch {}
    }
  }
  const filtered = entries.filter(e => !e.enclave || e.enclave === enc);
  const byDepartment = { orchestration: 0, "design-house": 0, "software-house": 0 };
  let totalUsd = 0;
  let totalDurationMs = 0;
  for (const e of filtered) {
    const c = Number(e.cost_usd) || 0;
    const d = Number(e.duration_ms) || 0;
    totalUsd += c;
    totalDurationMs += d;
    const dept = byDepartment[e.department] !== undefined ? e.department : "orchestration";
    byDepartment[dept] = Number((byDepartment[dept] + c).toFixed(4));
  }
  totalUsd = Number(totalUsd.toFixed(4));
  const cap = Number(budget.cap_usd) || 0;
  return {
    enclave: enc,
    ledger_path: ledgerPath,
    run_count: filtered.length,
    total_cost_usd: totalUsd,
    total_duration_ms: totalDurationMs,
    cap_usd: cap,
    over_budget: cap > 0 && totalUsd > cap,
    by_department: byDepartment,
    department_caps: budget.department_caps || {},
    recent: filtered.slice(-8).reverse()
  };
}

export function recordSpendEntry({
  enclave = "default",
  repoDir = process.cwd(),
  department = "orchestration",
  harness = "cli",
  model = "",
  input_tokens = 0,
  output_tokens = 0,
  cache_read_tokens = 0,
  duration_ms = 0,
  cost_usd = undefined,
  ticket_id = "",
  note = ""
} = {}) {
  const enc = assertSafePathSegment(enclave && enclave !== "unbound" ? enclave : "default", "enclave name");
  const ws = resolveEnclaveWorkspace(enc, repoDir);
  const baseRepo = canonicalPath(repoDir || ws.workspace_path || process.cwd());
  const ledgerPath = getSpendLedgerPath(baseRepo);
  ensureDir(path.dirname(ledgerPath));
  const dept = ["orchestration", "design-house", "software-house"].includes(String(department || "").trim().toLowerCase())
    ? String(department).trim().toLowerCase()
    : "orchestration";
  const normHarness = normalizeHarness(harness, { fallback: "cli" });
  const tIn = Math.max(0, Number(input_tokens) || 0);
  const tOut = Math.max(0, Number(output_tokens) || 0);
  const tCache = Math.max(0, Number(cache_read_tokens) || 0);
  const est = estimateTokenUsd(normHarness, tIn, tOut, 0, { model, cacheReadTokens: tCache });
  const hasExplicitCost = cost_usd !== undefined && cost_usd !== null && cost_usd !== "" && !Number.isNaN(Number(cost_usd));
  const finalCost = hasExplicitCost ? Number(Math.max(0, Number(cost_usd)).toFixed(4)) : est.cost_usd;

  const entry = {
    ts: new Date().toISOString(),
    enclave: enc,
    department: dept,
    harness: normHarness,
    billing_mode: est.billing_mode,
    model: est.model,
    input_tokens: tIn,
    output_tokens: tOut,
    cache_read_tokens: tCache,
    duration_ms: Math.max(0, Number(duration_ms) || 0),
    cost_usd: finalCost,
    est_spend_usd: finalCost,
    ticket_id: ticket_id ? String(ticket_id).trim().toUpperCase() : "",
    note: redactSecrets(String(note || "").trim())
  };
  fs.appendFileSync(ledgerPath, JSON.stringify(entry) + "\n", "utf8");
  recordTelemetryEvent({
    kind: "spend_run",
    harness: normHarness,
    enclave: enc,
    cwd: baseRepo,
    model: entry.model,
    tokens_in: tIn,
    tokens_out: tOut,
    cache_read_tokens: tCache,
    duration_ms: entry.duration_ms,
    cost_usd: finalCost,
    ticket_id: entry.ticket_id,
    summary: entry.note || `${dept} run (${normHarness})`
  });
  return { entry, status: getSpendStatus({ enclave: enc, repoDir: baseRepo }) };
}

// ── Proof-First ATDD Helpers (LOO-110) ──────────────────────────────────────
export function clarifyTicket(enclaveName, ticketId, { why = "", boundaries = "", edge_cases = "", clear = true } = {}) {
  const safeWhy = redactSecrets(String(why || "").trim());
  const safeBoundaries = redactSecrets(String(boundaries || "").trim());
  const safeEdgeCases = redactSecrets(String(edge_cases || "").trim());
  if (clear && (!safeWhy || !safeBoundaries || !safeEdgeCases)) {
    throw new Error("Gate 0: why, boundaries, and edge_cases are required to mark clarification_status='clear'.");
  }
  return updateTicket(enclaveName, ticketId, {
    clarifications: { why: safeWhy, boundaries: safeBoundaries, edge_cases: safeEdgeCases },
    clarification_status: clear ? "clear" : "needs_questions"
  });
}

export function recordRedCheck(enclaveName, ticketId, { cmd = "", log = "", repoDir = "" } = {}) {
  const safeCmd = String(cmd || "").trim();
  let combinedLog = redactSecrets(String(log || "").trim());
  if (safeCmd) {
    const ws = resolveEnclaveWorkspace(enclaveName, repoDir || process.cwd());
    const cwd = canonicalPath(repoDir || ws.workspace_path || process.cwd());
    const res = spawnSync("sh", ["-lc", safeCmd], { cwd, encoding: "utf8", timeout: 60000 });
    const exitCode = typeof res.status === "number" ? res.status : 1;
    if (exitCode === 0) {
      throw new Error(`Gate 2: Red check command '${safeCmd}' exited 0 (must fail before implementation).`);
    }
    combinedLog = redactSecrets(`$ ${safeCmd} (exit ${exitCode})\n${res.stdout || ""}\n${res.stderr || ""}`.trim()).slice(-2000);
  }
  if (!combinedLog) {
    throw new Error("Gate 2: Provide --cmd or --log showing the failing pre-implementation test.");
  }
  return updateTicket(enclaveName, ticketId, {
    tdd_red_verified: true,
    tdd_red_log: combinedLog
  });
}
