/**
 * LoopCraft Orchestration Layer (LoopCraft OL) v6.1.0 — Shared Runtime Refresh & Subagent Compiler
 * Used identically by both CLI (`loopcraft init`) and Browser Installer (`POST /api/install/run`).
 */

import fs from "node:fs";
import path from "node:path";
import {
  PKG_ROOT,
  getHome,
  getLcHome,
  getSkillTargetRoots,
  ensureDir,
  readJsonSafe,
  writeJson,
  migrateLegacyUserState,
  writeInstalledManifest,
  detectInitiatingHarness,
  probeEnvironment,
  saveHarnessProfile
} from "./store.mjs";

export const BUNDLED_SKILLS = ["loopcraft", "security-appsec", "grill", "wildcard"];

export function getShimFiles() {
  const h = getHome();
  return [
    path.join(h, ".gemini", "AGENTS.md"),
    path.join(h, ".claude", "CLAUDE.md"),
    path.join(h, ".codex", "AGENTS.md")
  ];
}

export function getAgentTargetDirs() {
  const h = getHome();
  return {
    claude: path.join(h, ".claude", "agents"),
    gemini: path.join(h, ".gemini", "config", "agents"),
    antigravity: path.join(h, ".agents", "agents"),
    codex: path.join(h, ".codex", "agents")
  };
}

const SHIM_START = "<!-- LOOPCRAFT-OS:START -->";
const SHIM_END = "<!-- LOOPCRAFT-OS:END -->";
const DORMANT_SHIM = `${SHIM_START}
## LoopCraft Orchestration Layer (LoopCraft OL) v6.1.0 (Dormant Until Invoked)
Stay dormant during plain chats. Wake ONLY on \`/loopcraft\` or \`boot LoopCraft OL\`.
On wake-up, read \`~/.loopcraft/skills/loopcraft/SKILL.md\` and run \`loopcraft context\` (do NOT read raw config JSON files into context).
On \`/loopcraft off\`, stand down cleanly to plain chat.
${SHIM_END}`;

export function copyFileExec(src, dst, exec = false) {
  ensureDir(path.dirname(dst));
  fs.copyFileSync(src, dst);
  if (exec) {
    try { fs.chmodSync(dst, 0o755); } catch {}
  }
}

export function copyDir(src, dst) {
  ensureDir(dst);
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

export function upsertShim(filePath) {
  ensureDir(path.dirname(filePath));
  let content = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : "";
  const blockRe = new RegExp(`${SHIM_START}[\\s\\S]*?${SHIM_END}`, "m");
  if (blockRe.test(content)) {
    content = content.replace(blockRe, DORMANT_SHIM);
  } else {
    content = content.trimEnd() ? `${content.trimEnd()}\n\n${DORMANT_SHIM}\n` : `${DORMANT_SHIM}\n`;
  }
  fs.writeFileSync(filePath, content, "utf8");
}

export function removeShim(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, "utf8");
  const blockRe = new RegExp(`\\n*${SHIM_START}[\\s\\S]*?${SHIM_END}\\n*`, "m");
  const updated = content.replace(blockRe, "\n").trim();
  fs.writeFileSync(filePath, updated ? updated + "\n" : "", "utf8");
}

export function loadAgentSpecs() {
  const localSpec = path.join(getLcHome(), "agents.json");
  const pkgSpec = path.join(PKG_ROOT, "defaults", "agents.json");
  return readJsonSafe(localSpec, readJsonSafe(pkgSpec, { agents: [] })).agents || [];
}

function escapeYamlScalar(str) {
  const s = String(str || "").replace(/\r?\n/g, " ").trim();
  if (/[:#[\]{}&*!|>'"%@`]/.test(s)) return JSON.stringify(s);
  return s;
}

function compileClaudeAgent(spec) {
  const modelMap = { fast: "haiku", balanced: "sonnet", deep: "opus", inherit: "inherit" };
  const lines = [
    "---",
    `name: ${spec.name}`,
    `description: ${escapeYamlScalar(spec.description)}`
  ];
  if (spec.access === "read-only") lines.push("tools: Read, Grep, Glob");
  lines.push(`model: ${modelMap[spec.tier] || "inherit"}`);
  if (spec.max_turns) lines.push(`maxTurns: ${spec.max_turns}`);
  if (spec.omit_claude_md) lines.push("omitClaudeMd: true");
  lines.push("---", spec.instructions.trim(), "");
  return lines.join("\n");
}

function compileGeminiAgent(spec) {
  const lines = [
    "---",
    `name: ${spec.name}`,
    `description: ${escapeYamlScalar(spec.description)}`,
    "kind: local"
  ];
  if (spec.access === "read-only") lines.push("tools:", "  - read_file", "  - grep_search", "  - glob");
  lines.push("---", spec.instructions.trim(), "");
  return lines.join("\n");
}

function compileAntigravityAgent(spec) {
  const accessNote = spec.access === "read-only"
    ? "\n\n**Access Constraint**: Operate strictly read-only. Never modify or delete files."
    : "";
  return [
    "---",
    `name: ${spec.name}`,
    `description: ${escapeYamlScalar(spec.description)}`,
    "---",
    spec.instructions.trim() + accessNote,
    ""
  ].join("\n");
}

function compileCodexAgent(spec) {
  const sandbox = spec.access === "read-only" ? "read-only" : "workspace-write";
  const effortMap = { fast: "low", balanced: "medium", deep: "high", inherit: "medium" };
  const effort = effortMap[spec.tier] || "medium";
  const safeBody = spec.instructions.trim().replace(/\\/g, "\\\\").replace(/"""/g, '\\"\\"\\"');
  return [
    `name = ${JSON.stringify(spec.name)}`,
    `description = ${JSON.stringify(spec.description)}`,
    `sandbox_mode = ${JSON.stringify(sandbox)}`,
    `model_reasoning_effort = ${JSON.stringify(effort)}`,
    `developer_instructions = """`,
    safeBody,
    `"""`,
    ""
  ].join("\n");
}

export function compileAllAgents(targetFilter = "all") {
  const specs = loadAgentSpecs();
  const dirs = getAgentTargetDirs();
  const allTargets = ["claude", "gemini", "antigravity", "codex"];
  let targets;
  if (Array.isArray(targetFilter)) {
    targets = [...new Set(targetFilter.map(t => String(t || "").trim().toLowerCase()).filter(Boolean))];
    if (targets.length === 0) targets = allTargets;
  } else if (targetFilter === "detected") {
    const probed = probeEnvironment();
    targets = (probed.runtimes || []).filter(r => r.bin_found || r.config_exists).map(r => r.id);
    if (targets.length === 0) targets = allTargets;
  } else if (targetFilter === "all") {
    targets = allTargets;
  } else {
    targets = [targetFilter];
  }
  const written = [];
  for (const t of targets) {
    const dir = dirs[t];
    if (!dir) throw new Error(`Unknown target '${t}'. Expected: all, claude, gemini, antigravity, or codex.`);
    ensureDir(dir);
    for (const spec of specs) {
      let ext = ".md";
      let body = "";
      if (t === "claude") body = compileClaudeAgent(spec);
      else if (t === "gemini") body = compileGeminiAgent(spec);
      else if (t === "antigravity") body = compileAntigravityAgent(spec);
      else if (t === "codex") {
        ext = ".toml";
        body = compileCodexAgent(spec);
      }
      const outPath = path.join(dir, `${spec.name}${ext}`);
      fs.writeFileSync(outPath, body, "utf8");
      written.push(outPath);
    }
  }
  return { count: specs.length, targets, written };
}

export function registerClaudeCommand() {
  const cmdFile = path.join(getHome(), ".claude", "commands", "loopcraft.md");
  ensureDir(path.dirname(cmdFile));
  fs.writeFileSync(
    cmdFile,
    "---\ndescription: Boot LoopCraft Orchestration Layer (LoopCraft OL) v6.1.0 (optional arg: <ticket-id|goal> | observer | governed | patrol | autonomous | bare | resume | handoff | retro | off)\n---\nRead `~/.loopcraft/skills/loopcraft/SKILL.md`, run `loopcraft context`, and boot LoopCraft OL v6.1.0 with argument: $ARGUMENTS\n",
    "utf8"
  );
}

export function registerHooksSafely() {
  const h = getHome();
  const guardPath = path.join(getLcHome(), "bin", "guardrail.py");
  const claudeSettingsPath = path.join(h, ".claude", "settings.json");
  ensureDir(path.dirname(claudeSettingsPath));
  const claudeCfg = readJsonSafe(claudeSettingsPath, {});
  if (fs.existsSync(claudeSettingsPath)) fs.copyFileSync(claudeSettingsPath, `${claudeSettingsPath}.loopcraft.bak`);
  claudeCfg.hooks = claudeCfg.hooks || {};
  claudeCfg.hooks.PreToolUse = claudeCfg.hooks.PreToolUse || [];
  const claudeCmd = `python3 "${guardPath}" --runtime claude --event pre_tool_use`;
  const claudePostCmd = `python3 "${guardPath}" --runtime claude --event post_tool_use`;
  let claudeChanged = false;
  if (!JSON.stringify(claudeCfg.hooks.PreToolUse).includes("guardrail.py")) {
    claudeCfg.hooks.PreToolUse.push({
      matcher: "Bash|Edit|Write|MultiEdit|Read",
      hooks: [{ type: "command", command: claudeCmd, timeout: 30, onFailure: "block" }]
    });
    claudeChanged = true;
  }
  claudeCfg.hooks.PostToolUse = claudeCfg.hooks.PostToolUse || [];
  if (!JSON.stringify(claudeCfg.hooks.PostToolUse).includes("guardrail.py")) {
    claudeCfg.hooks.PostToolUse.push({
      matcher: "Edit|Write|MultiEdit|Bash",
      hooks: [{ type: "command", command: claudePostCmd, timeout: 5 }]
    });
    claudeChanged = true;
  }
  if (claudeChanged) writeJson(claudeSettingsPath, claudeCfg);

  const agyHooksPath = path.join(h, ".gemini", "config", "hooks.json");
  ensureDir(path.dirname(agyHooksPath));
  const agyCfg = readJsonSafe(agyHooksPath, {});
  if (fs.existsSync(agyHooksPath)) fs.copyFileSync(agyHooksPath, `${agyHooksPath}.loopcraft.bak`);
  if (!agyCfg["loopcraft-guard"]) {
    agyCfg["loopcraft-guard"] = {
      PreToolUse: [{
        matcher: "*",
        hooks: [{
          type: "command",
          command: `python3 "${guardPath}" --runtime antigravity --event pre_tool_use`,
          timeout: 30
        }]
      }],
      PostToolUse: [{
        matcher: "*",
        hooks: [{
          type: "command",
          command: `python3 "${guardPath}" --runtime antigravity --event post_tool_use`,
          timeout: 5
        }]
      }]
    };
    writeJson(agyHooksPath, agyCfg);
  }
}

export function removeHooksCleanly() {
  const h = getHome();
  const claudeSettingsPath = path.join(h, ".claude", "settings.json");
  if (fs.existsSync(claudeSettingsPath)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(claudeSettingsPath, "utf8"));
      if (cfg.hooks) {
        let changed = false;
        for (const hookEv of ["PreToolUse", "PostToolUse"]) {
          if (Array.isArray(cfg.hooks[hookEv])) {
            cfg.hooks[hookEv] = cfg.hooks[hookEv].filter(e => !JSON.stringify(e).includes("guardrail.py"));
            if (cfg.hooks[hookEv].length === 0) delete cfg.hooks[hookEv];
            changed = true;
          }
        }
        if (Object.keys(cfg.hooks).length === 0) delete cfg.hooks;
        if (changed) writeJson(claudeSettingsPath, cfg);
      }
    } catch {}
  }
  const agyHooksPath = path.join(h, ".gemini", "config", "hooks.json");
  if (fs.existsSync(agyHooksPath)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(agyHooksPath, "utf8"));
      if (cfg["loopcraft-guard"]) {
        delete cfg["loopcraft-guard"];
        writeJson(agyHooksPath, cfg);
      }
    } catch {}
  }
}

export function refreshOsRuntime({
  forceDefaults = false,
  withHooks = false,
  upgrade = false,
  writeManifest = false,
  targets = "all",
  harnesses = null,
  primaryHarness = null,
  customPaths = null
} = {}) {
  const lcHome = getLcHome();
  ensureDir(lcHome);
  migrateLegacyUserState();

  copyDir(path.join(PKG_ROOT, "skills"), path.join(lcHome, "skills"));
  copyFileExec(path.join(PKG_ROOT, "runtime", "guardrail.py"), path.join(lcHome, "bin", "guardrail.py"), true);
  copyFileExec(path.join(PKG_ROOT, "runtime", "sec_diff.py"), path.join(lcHome, "bin", "sec_diff.py"), true);
  copyFileExec(path.join(PKG_ROOT, "runtime", "verify.sh"), path.join(lcHome, "bin", "verify.sh"), true);
  copyFileExec(path.join(PKG_ROOT, "runtime", "proof.py"), path.join(lcHome, "bin", "proof.py"), true);

  for (const cfg of ["profiles.json", "skills.json", "agents.json", "board.json", "personas.json"]) {
    const dst = path.join(lcHome, cfg);
    if (forceDefaults || upgrade || !fs.existsSync(dst)) {
      fs.copyFileSync(path.join(PKG_ROOT, "defaults", cfg), dst);
    }
  }

  for (const targetRoot of getSkillTargetRoots()) {
    for (const sk of BUNDLED_SKILLS) {
      copyDir(path.join(lcHome, "skills", sk), path.join(targetRoot, sk));
    }
  }

  const targetFilter = Array.isArray(harnesses) && harnesses.length > 0 ? harnesses : targets;
  const compiled = compileAllAgents(targetFilter);
  const legacyGeminiAgents = path.join(getHome(), ".gemini", "agents");
  if (fs.existsSync(legacyGeminiAgents)) {
    try {
      for (const entry of fs.readdirSync(legacyGeminiAgents, { withFileTypes: true })) {
        if (entry.isFile() && /^loopcraft-.*\.md$/i.test(entry.name)) {
          fs.unlinkSync(path.join(legacyGeminiAgents, entry.name));
        }
      }
    } catch {}
  }
  for (const shim of getShimFiles()) upsertShim(shim);
  registerClaudeCommand();
  if (withHooks) registerHooksSafely();

  const detected = detectInitiatingHarness(process.env, process.argv, "");
  let harnessProfile = null;
  if (harnesses || primaryHarness || customPaths) {
    harnessProfile = saveHarnessProfile({
      primary_harness: primaryHarness || (detected !== "unknown" ? detected : undefined),
      enabled_harnesses: Array.isArray(harnesses) ? harnesses : undefined,
      custom_paths: customPaths && typeof customPaths === "object" ? customPaths : undefined
    });
  }
  const extraManifest = detected && detected !== "unknown" ? { initiating_harness: detected } : {};
  const manifest = writeManifest ? writeInstalledManifest(extraManifest) : null;
  return { compiled, manifest, harnessProfile };
}
