#!/usr/bin/env node
/**
 * LoopCraft Orchestration Layer (LoopCraft OL) v6.1.0 — Cross-Runtime CLI
 * Commands:
 *   loopcraft init [--yes] [--cli] [--upgrade] [--role <archetype>] [--mode dayjob|solo] [--profile governed|...] [--path <dir>] [--with-hooks] [--no-ui]
 *   loopcraft ui [--port 4318] [--no-open]
 *   loopcraft board [open|columns|add-col|rename-col|remove-col]
 *   loopcraft ticket <create|list|move|edit|delete>
 *   loopcraft goal <list|create|show|update|delete|milestone>
 *   loopcraft worktree <ticket-id> [--enclave <name>]
 *   loopcraft brain distill [--enclave <name>] [--ticket <id>]
 *   loopcraft update [--check] [--force]
 *   loopcraft persona <show|add|use>
 *   loopcraft skills <list|install|audit>
 *   loopcraft hud
 *   loopcraft agents <build|list> [--target all|claude|gemini|antigravity|codex]
 *   loopcraft context [--intent "..."] [--files "a,b"] [--json]
 *   loopcraft route --intent "..." [--files "a,b"] [--json]
 *   loopcraft task <init|add|start|pass|fail|list>
 *   loopcraft pivot --gate <name> --error "<msg>"
 *   loopcraft enclave <add|list>
 *   loopcraft preflight <enclave>
 *   loopcraft session <start|stop>
 *   loopcraft doctor
 *   loopcraft uninstall [--purge]
 */

import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import crypto from "node:crypto";
import readline from "node:readline/promises";
import { spawnSync } from "node:child_process";
import {
  PKG_ROOT,
  getHome,
  getLcHome,
  getUserHome,
  getSkillTargetRoots,
  getOsVersion,
  getInstalledManifestPath,
  loadInstalledManifest,
  isInstalled,
  writeInstalledManifest,
  installSkillSafely,
  createTicketWorktree,
  distillEnclaveBrain,
  checkForUpdates,
  applyUpdate,
  ensureDir,
  readJsonSafe,
  writeJson,
  canonicalPath,
  hasBin,
  findInstalledSkillDirs,
  getCatalog,
  loadPersonas,
  savePersonas,
  getActivePersona,
  upsertRole,
  isUnsafeRootPath,
  detectTopology,
  scanStackSignals,
  discoverCandidateWorkspaces,
  computeSkillRecommendations,
  loadWorkspaces,
  getEnclaveDir,
  ensureEnclaveScaffold,
  bindEnclave,
  resolveWorkspace,
  resolveEnclaveWorkspace,
  getBoard,
  addBoardColumn,
  renameBoardColumn,
  removeBoardColumn,
  listTickets,
  createTicket,
  updateTicket,
  deleteTicket,
  smartIntakeTicket,
  listSessions,
  promoteSessionToTicket,
  recordTelemetryEvent,
  stopActiveSessions,
  computeDashboardMetrics,
  detectInitiatingHarness,
  probeEnvironment,
  saveHarnessProfile,
  generateHandoffSnapshot,
  loadLatestHandoff,
  renderHandoffMarkdown,
  buildHandoffResumePrompt,
  HARNESS_META,
  rememberBrainFact,
  searchBrainMemory,
  listUserSkills,
  addUserSkill,
  toggleUserSkill,
  loadUserAgents,
  createUserAgent,
  getSpendStatus,
  recordSpendEntry,
  setEnclaveBudget,
  clarifyTicket,
  recordRedCheck
} from "./store.mjs";
import { runHeadlessHarness } from "./harness_runner.mjs";
import { renderMcpClientConfig, startMcpStdioServer } from "./mcp_server.mjs";
import { generateMediaConcepts } from "./media_adapter.mjs";
import { generateDeployPlan } from "./deploy_advisor.mjs";
import {
  listGoals,
  getGoal,
  computeGoalsSummary,
  createGoal,
  updateGoal,
  deleteGoal,
  addGoalMilestone,
  updateGoalMilestone,
  deleteGoalMilestone
} from "./goals.mjs";
import {
  buildDiscoveryQuestions,
  runGoalDiscovery,
  applyDiscoveryToGoal
} from "./goal_discovery.mjs";
import {
  buildApprovalPlan,
  approveGoal
} from "./goal_approval.mjs";
import { runGoal } from "./goal_runner.mjs";
import {
  BUNDLED_SKILLS,
  getShimFiles,
  getAgentTargetDirs,
  removeShim,
  loadAgentSpecs,
  compileAllAgents,
  removeHooksCleanly,
  refreshOsRuntime
} from "./installer_core.mjs";
import { startControlPlane } from "./server.mjs";

const HOME = getHome();
const LC_HOME = getLcHome();
const USER_HOME = getUserHome();
const SKILL_TARGET_ROOTS = getSkillTargetRoots();

function parseFlags(args) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith("--")) {
      const k = args[i].slice(2);
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[k] = next;
        i++;
      } else {
        flags[k] = true;
      }
    } else {
      positional.push(args[i]);
    }
  }
  return { flags, positional };
}

function detectRuntimes() {
  const found = [];
  if (fs.existsSync(path.join(HOME, ".gemini")) || hasBin("agy") || hasBin("gemini")) found.push("Antigravity / Gemini CLI");
  if (fs.existsSync(path.join(HOME, ".claude")) || hasBin("claude")) found.push("Claude Code");
  if (fs.existsSync(path.join(HOME, ".codex")) || hasBin("codex")) found.push("Codex CLI");
  return found;
}

function hasDesktopGui() {
  if (process.platform === "darwin" || process.platform === "win32") return true;
  if (process.platform === "linux") return Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
  return false;
}

function cmdAgents(args) {
  const sub = args[0];
  const { flags } = parseFlags(args.slice(1));
  if (sub === "build") {
    const res = compileAllAgents(flags.target || "all");
    console.log(`✅ Compiled ${res.count} subagents across [${res.targets.join(", ")}] (${res.written.length} files written).`);
    return;
  }
  if (sub === "list") {
    for (const s of loadAgentSpecs()) {
      console.log(`  - ${s.name.padEnd(22)} access=${s.access.padEnd(9)} tier=${s.tier.padEnd(8)} ${s.description.slice(0, 72)}`);
    }
    return;
  }
  console.error("Usage: loopcraft agents <build|list> [--target all|claude|gemini|antigravity|codex]");
  process.exit(1);
}

// ── Interactive Terminal Checkbox & Onboarding Wizard ────────────────────────
async function selectMultiCheckboxes(rl, items) {
  // Interactive toggle loop using readline (works reliably across all terminals & SSH)
  const selected = new Set(items.filter(i => i.checked).map(i => i.id));
  while (true) {
    console.log("\nSelect skills to enable/install (type numbers like '1,4' to toggle, 'all', 'none', or press Enter to confirm):");
    items.forEach((item, idx) => {
      const mark = selected.has(item.id) ? "[x]" : "[ ]";
      const lock = item.locked ? " (required)" : "";
      console.log(`  ${String(idx + 1).padStart(2)}. ${mark} ${item.label.padEnd(32)} — ${item.reason}${lock}`);
    });
    const ans = (await rl.question("> ")).trim().toLowerCase();
    if (!ans) break;
    if (ans === "all") {
      for (const it of items) selected.add(it.id);
      continue;
    }
    if (ans === "none") {
      for (const it of items) {
        if (!it.locked) selected.delete(it.id);
      }
      continue;
    }
    const nums = ans.split(/[\s,]+/).map(n => Number(n)).filter(n => Number.isInteger(n) && n >= 1 && n <= items.length);
    for (const n of nums) {
      const it = items[n - 1];
      if (it.locked) continue;
      if (selected.has(it.id)) selected.delete(it.id);
      else selected.add(it.id);
    }
  }
  return [...selected];
}

async function cmdInit(args) {
  const { flags } = parseFlags(args);
  if (args.includes("--help") || args.includes("-h") || Boolean(flags.help)) {
    console.log(`LoopCraft OL v${getOsVersion()} — Installer & Onboarding (loopcraft init)
Usage:
  loopcraft init [options]

Options:
  --yes               Non-interactive setup using detected defaults
  --cli               Run interactive 6-step terminal onboarding wizard
  --upgrade           Non-destructive OS runtime upgrade (preserves ~/.loopcraft/user/)
  --path <dir>        Target project or multi-repo workspace directory
  --enclave <name>    Enclave name for isolated memory & tickets
  --role <archetype>  Persona archetype (fullstack|backend|frontend|architect|ceo|founder)
  --mode <mode>       Work mode: dayjob (L1 governed) or solo (L3 autonomous)
  --profile <name>    Governance profile: observer|governed|patrol|autonomous
  --note "<text>"     1-line working style note
  --with-hooks        Register guardrail hooks cleanly for active harnesses
  --force-defaults    Overwrite OS default JSON templates during upgrade/init
  --no-ui             Do not start the browser Control Plane after setup
  --no-open           Start UI without auto-opening a browser window
  --port <num>        Control Plane port (default: 4318)
  -h, --help          Show this help message and exit`);
    return;
  }
  const forceDefaults = Boolean(flags["force-defaults"]);
  const withHooks = Boolean(flags["with-hooks"]);
  const upgrade = Boolean(flags.upgrade);
  const isTTY = Boolean(process.stdin.isTTY && process.stdout.isTTY);

  if (upgrade) {
    const { compiled } = refreshOsRuntime({ forceDefaults: true, withHooks, upgrade: true });
    const prevManifest = loadInstalledManifest() || {};
    const firstWs = loadWorkspaces().workspaces?.[0]?.enclave || "default";
    const manifest = writeInstalledManifest({
      active_enclave: prevManifest.active_enclave || firstWs,
      skills_installed: prevManifest.skills_installed || []
    });
    console.log(`✅ Upgraded LoopCraft OL v${getOsVersion()} runtime (${compiled.count} subagents compiled, ${USER_HOME} preserved, manifest v${manifest.version}).`);
    return;
  }

  // Launch the distraction-free 6-screen browser installer by default on desktop GUIs
  if (!flags.cli && !flags.yes && !flags.interactive && !flags["no-ui"] && !flags.path && hasDesktopGui()) {
    refreshOsRuntime({ forceDefaults, withHooks });
    await startControlPlane({
      port: Number(flags.port || process.env.LOOPCRAFT_PORT || 4318),
      openBrowser: !flags["no-open"] && !process.env.LOOPCRAFT_NO_OPEN,
      defaultCwd: process.cwd(),
      mode: "installer"
    });
    return;
  }

  const interactive = Boolean(flags.interactive || flags.cli) || (isTTY && !flags.yes);
  const { compiled } = refreshOsRuntime({ forceDefaults, withHooks });

  // Determine target directory, persona, governance profile & selected skills
  let targetDir = flags.path ? canonicalPath(flags.path) : canonicalPath(process.cwd());
  let bindTarget = Boolean(flags.path);
  let archetype = String(flags.role || "fullstack");
  let workMode = String(flags.mode || "dayjob");
  let profile = String(flags.profile || "governed");
  let roleNote = String(flags.note || "");
  let selectedSkills = [];
  let launchUi = false;

  if (interactive) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
      console.log(`
╭───────────────────────────────────────────────────────────────────────╮
│  LOOPCRAFT OS v${getOsVersion()} — TERMINAL INSTALLER (6-STEP CLI WIZARD)         │
╰───────────────────────────────────────────────────────────────────────╯`);

      // Step 1: Workspace & Stack Detection
      const cwdTopo = detectTopology(targetDir);
      const unsafe = isUnsafeRootPath(targetDir) || cwdTopo.kind === "directory";
      if (unsafe) {
        console.log(`\n[1/5] Current folder (${targetDir}) is a root/general directory.`);
        const candidates = discoverCandidateWorkspaces();
        if (candidates.length > 0) {
          console.log("Discovered project workspaces:");
          candidates.forEach((c, i) => {
            console.log(`  ${i + 1}. ${c.name} (${c.path}) [${c.topology}: ${c.repo_count} repos, ${c.worktree_count} worktrees]`);
          });
        }
        const dirAns = (await rl.question("Enter number or folder path to bind (or Enter to skip binding for now): ")).trim();
        if (dirAns) {
          const idx = Number(dirAns);
          if (Number.isInteger(idx) && idx >= 1 && idx <= candidates.length) {
            targetDir = candidates[idx - 1].path;
            bindTarget = true;
          } else {
            targetDir = canonicalPath(dirAns);
            bindTarget = true;
          }
        }
      } else {
        const bindAns = (await rl.question(`\n[1/5] Detected ${cwdTopo.kind} at ${targetDir}. Bind as an enclave? (Y/n): `)).trim().toLowerCase();
        bindTarget = bindAns !== "n" && bindAns !== "no";
      }

      // Step 2: Persona & Role Studio
      const archetypes = getCatalog("personas").archetypes || [];
      console.log("\n[2/5] Who is installing? Pick your primary role:");
      archetypes.forEach((a, idx) => {
        console.log(`  ${idx + 1}. ${a.label} — ${a.summary}`);
      });
      const roleAns = (await rl.question("Choose role [1]: ")).trim();
      const roleIdx = Number(roleAns);
      if (Number.isInteger(roleIdx) && roleIdx >= 1 && roleIdx <= archetypes.length) {
        archetype = archetypes[roleIdx - 1].id;
      }

      const modeAns = (await rl.question("Primary context — [1] Day-Job Team Repo (L1 Governed) or [2] Personal / Greenfield (L3 Ready) [1]: ")).trim();
      workMode = modeAns === "2" ? "solo" : "dayjob";
      roleNote = (await rl.question("Optional 1-line working style / stack note (Enter to skip): ")).trim();

      // Step 3: Governance Profile
      const profAns = (await rl.question("\n[3/5] Default governance profile — [1] L1 Steward (Governed, Default) · [2] L0 Scout · [3] L2 Sentinel · [4] L3 Autopilot [1]: ")).trim();
      const profMap = { "1": "governed", "2": "observer", "3": "patrol", "4": "autonomous" };
      profile = profMap[profAns] || "governed";

      // Step 4: Selective Skill Matrix
      const scan = bindTarget ? scanStackSignals(targetDir) : { signals: [] };
      const recs = computeSkillRecommendations({ archetype, signals: scan.signals });
      const checkboxItems = recs.map(r => ({
        id: r.id,
        label: r.name || r.id,
        reason: r.reason,
        locked: r.tier === "core",
        checked: r.recommended || r.installed
      }));
      console.log("\n[4/5] Selective Skill Matrix (tailored to your role + detected stack):");
      selectedSkills = await selectMultiCheckboxes(rl, checkboxItems);

      // Step 5: Control Plane Launch
      const uiAns = (await rl.question("\n[5/5] Open LoopCraft Local Control Plane UI in your browser (http://127.0.0.1:4318)? (Y/n): ")).trim().toLowerCase();
      launchUi = uiAns !== "n" && uiAns !== "no";
    } finally {
      rl.close();
    }
  } else {
    const scan = bindTarget ? scanStackSignals(targetDir) : { signals: [] };
    const recs = computeSkillRecommendations({ archetype, signals: scan.signals });
    if (flags.skills) {
      selectedSkills = String(flags.skills).split(",").map(s => s.trim()).filter(Boolean);
    } else {
      selectedSkills = recs.filter(r => r.recommended).map(r => r.id);
    }
  }

  // Save Persona Role
  const savedRole = upsertRole({
    archetype,
    work_mode: workMode,
    default_profile: profile,
    note: roleNote,
    preferred_skills: selectedSkills
  });

  // Bind enclave if a valid project directory was selected/passed
  let boundEntry = null;
  if (bindTarget && targetDir && fs.existsSync(targetDir)) {
    const encName = String(flags.enclave || path.basename(targetDir).toLowerCase().replace(/[^a-z0-9-]+/g, "-") || "default");
    const scopes = flags.scope ? String(flags.scope).split(",").map(s => s.trim()).filter(Boolean) : [];
    boundEntry = bindEnclave({
      name: encName,
      targetPath: targetDir,
      profile,
      scopes,
      coauthor: flags.coauthor || "omit",
      roleId: savedRole.id,
      vpnUrl: flags["vpn-url"] || ""
    });
  } else {
    ensureEnclaveScaffold("default");
  }

  // Install any newly checked external skills via unified safe installer + security audit
  if (!flags["no-skill-install"] && interactive) {
    const installedNow = findInstalledSkillDirs();
    const catalog = getCatalog("skills").skills || [];
    for (const skId of selectedSkills) {
      const spec = catalog.find(s => s.id === skId);
      if (spec && !spec.bundled && !(spec.local_names || [skId]).some(n => installedNow.has(n))) {
        console.log(`Installing & auditing skill: ${skId}...`);
        const skRes = installSkillSafely(skId);
        console.log(skRes.ok ? `  ✓ Installed ${skId}` : `  ⚠ Skipped ${skId}: ${skRes.error || "not found"}`);
      }
    }
  }

  writeInstalledManifest({
    active_enclave: boundEntry ? boundEntry.enclave : "default",
    skills_installed: selectedSkills
  });

  const probe = probeEnvironment();
  const readyHarnesses = (probe.runtimes || []).filter(r => r.bin_found || r.config_exists).map(r => r.id);
  const primaryHarness = probe.initiating_harness !== "unknown" ? probe.initiating_harness : (readyHarnesses[0] || null);
  saveHarnessProfile({
    primary_harness: primaryHarness,
    enabled_harnesses: readyHarnesses.length ? readyHarnesses : ["claude", "gemini", "antigravity", "codex"]
  });

  const detected = detectRuntimes();
  console.log(`
╭───────────────────────────────────────────────────────────────────────╮
│  LOOPCRAFT ORCHESTRATION LAYER v${getOsVersion()} — CONTROL PLANE READY          │
╰───────────────────────────────────────────────────────────────────────╯
  OS Home    : ${LC_HOME} (User state isolated in ${USER_HOME})
  Persona    : ${savedRole.title} (${savedRole.work_mode})
  Governance : ${profile} (L1 default; change anytime per enclave or in Web UI)
  Enclave    : ${boundEntry ? `${boundEntry.enclave} -> ${boundEntry.path}` : "default (bind anytime via 'loopcraft enclave add' or 'loopcraft ui')"}
  Runtimes   : ${detected.length ? detected.join(", ") : "Antigravity, Gemini CLI, Claude Code, Codex (all wired)"}
  Auth Mode  : Delegated local CLI auth (0 stored API keys)
  Subagents  : ${compiled.count} specialists compiled across ${compiled.targets.length} targets (${compiled.written.length} files)
  Web UI     : Run 'loopcraft ui' or 'loopcraft board' (http://127.0.0.1:4318)
`);

  if (launchUi && !flags["no-ui"]) {
    await startControlPlane({ port: Number(flags.port || 4318), openBrowser: !flags["no-open"], defaultCwd: targetDir });
  }
}

// ── Skill Routing, Context, Persona, Skills, Ticket, Board & HUD Commands ────
function globToRegex(glob) {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\//g, "(?:.*/)?")
    .replace(/\*\*/g, ".*")
    .replace(/\*/g, "[^/]*");
  return new RegExp(`^${escaped}$`, "i");
}

function routeSkills(intentText = "", fileList = []) {
  const catalog = getCatalog("skills");
  const installed = findInstalledSkillDirs();
  const intentLower = String(intentText || "").toLowerCase();
  const normFiles = fileList.map(f => f.trim().replace(/\\/g, "/")).filter(Boolean);

  const scored = [];
  for (const sk of catalog.skills || []) {
    let score = 0;
    const reasons = [];
    for (const kw of sk.triggers?.intents || []) {
      if (intentLower.includes(kw.toLowerCase())) {
        score += 3;
        reasons.push(`intent:${kw}`);
      }
    }
    for (const g of sk.triggers?.globs || []) {
      const re = globToRegex(g);
      if (normFiles.some(f => re.test(f))) {
        score += 2;
        reasons.push(`glob:${g}`);
      }
    }
    if (score > 0) {
      const localNames = sk.local_names || [sk.id];
      const isInstalled = localNames.some(n => installed.has(n));
      scored.push({
        id: sk.id,
        score,
        installed: isInstalled,
        roles: sk.roles || [],
        install: sk.install || null,
        reasons: reasons.slice(0, 3)
      });
    }
  }

  const pairs = catalog.ui_routing_policy?.mutually_exclusive_pairs || [["taste", "hallmark"]];
  const dropped = new Set();
  for (const [a, b] of pairs) {
    const sa = scored.find(x => x.id === a);
    const sb = scored.find(x => x.id === b);
    if (sa && sb) {
      const hallmarkRef = sb.reasons.some(r => /reference|screenshot|url|redesign|landing/i.test(r));
      if (hallmarkRef || sb.score > sa.score) dropped.add(a);
      else dropped.add(b);
    }
  }

  const finalMatches = scored.filter(x => !dropped.has(x.id)).sort((a, b) => b.score - a.score);
  return {
    precedence: catalog.precedence || [],
    mounted: finalMatches.filter(x => x.installed),
    recommended_missing: finalMatches.filter(x => !x.installed)
  };
}

function cmdRoute(args) {
  const { flags } = parseFlags(args);
  const files = flags.files ? String(flags.files).split(",") : [];
  const res = routeSkills(flags.intent || "", files);
  if (flags.json) return console.log(JSON.stringify(res, null, 2));
  console.log(`Mounted : ${res.mounted.map(s => `${s.id} [${s.roles.join(",")}]`).join(", ") || "none"}`);
  console.log(`Missing : ${res.recommended_missing.map(s => `${s.id} (${s.install})`).join("; ") || "none"}`);
}

function cmdContext(args) {
  const { flags } = parseFlags(args);
  const cwd = process.cwd();
  const ws = resolveWorkspace(cwd);
  const topo = detectTopology(cwd);

  const secBins = ["gitleaks", "opengrep", "trivy", "osv-scanner"];
  const secReady = [];
  const secMissing = [];
  for (const b of secBins) {
    if (hasBin(b) || (b === "opengrep" && hasBin("semgrep"))) secReady.push(b);
    else secMissing.push(b);
  }

  const encDir = getEnclaveDir(ws.enclave === "unbound" ? "default" : ws.enclave);
  let adrCount = 0;
  let preflightEnabled = 0;
  if (fs.existsSync(encDir)) {
    const decFile = path.join(encDir, "decisions.md");
    if (fs.existsSync(decFile)) {
      adrCount = (fs.readFileSync(decFile, "utf8").match(/^##\s+/gm) || []).length;
    }
    const pf = readJsonSafe(path.join(encDir, "preflight.json"), { checks: [] });
    preflightEnabled = (pf.checks || []).filter(c => c.enabled).length;
  }

  const tickets = listTickets(ws.enclave);
  const activeTickets = tickets.filter(t => t.stage !== "done");
  const ledger = readJsonSafe(path.join(cwd, ".loop", "tasks.json"), null);
  const ledgerSummary = ledger
    ? `${ledger.slug}: ${(ledger.tasks || []).filter(t => t.status === "passed").length}/${(ledger.tasks || []).length} passed`
    : "none";

  const routed = (flags.intent || flags.files)
    ? routeSkills(flags.intent || "", flags.files ? String(flags.files).split(",") : [])
    : null;
  const pendingSuggestions = listSessions({ enclave: ws.enclave }).filter(s => s.suggest_ticket && !s.ticket_id);
  const latestHandoff = loadLatestHandoff(ws.enclave === "unbound" ? "default" : ws.enclave);

  const overrideTag = ws.profile_source === ".loop/config.json" ? " [via .loop/config.json]" : "";
  const payload = {
    version: getOsVersion(),
    initiating_harness: detectInitiatingHarness(process.env, process.argv, "cli"),
    persona: `${ws.persona.title} (${ws.persona.work_mode})`,
    persona_note: ws.persona.note || "",
    profile: `${ws.profile} (${ws.level}: ${ws.level_name})${overrideTag}`,
    profile_source: ws.profile_source,
    enclave: ws.enclave,
    adr_count: adrCount,
    preflight_checks: preflightEnabled,
    tickets_open: activeTickets.length,
    tickets_in_progress: activeTickets.filter(t => t.stage === "active").map(t => `${t.id}:${t.title}`).slice(0, 3),
    pending_ticket_suggestions: pendingSuggestions.length,
    latest_handoff: latestHandoff
      ? {
        created_at: latestHandoff.created_at,
        source_harness: latestHandoff.source_harness,
        blockers: latestHandoff.blockers || [],
        handoff_md_path: latestHandoff.handoff_md_path
      }
      : null,
    topology: topo,
    commit_scopes: ws.commit_conventions.known_scopes || [],
    ai_coauthor: ws.commit_conventions.ai_coauthor || "omit",
    security_ready: `${secReady.length}/4`,
    security_missing: secMissing,
    token_tools: {
      rtk: hasBin("rtk"),
      graphify: hasBin("graphify") || findInstalledSkillDirs().has("graphify")
    },
    subagents: "claude+gemini+antigravity+codex",
    task_ledger: ledgerSummary,
    routed_skills: routed
  };

  if (flags.json) return console.log(JSON.stringify(payload, null, 2));

  let topoStr = `${topo.kind} (${topo.repos[0] || path.basename(cwd)})`;
  if (topo.kind === "multi-repo") {
    const wtPart = topo.worktrees.length ? ` + ${topo.worktrees.length} worktrees` : "";
    topoStr = `Multi-Repo (${topo.repos.length} repos${wtPart}: ${topo.repos.slice(0, 5).join(", ")}${topo.repos.length > 5 ? "..." : ""})`;
  }

  console.log(`LOOPCRAFT OS v${getOsVersion()} | ${payload.profile}`);
  console.log(`Persona  : ${payload.persona}${payload.persona_note ? ` — "${payload.persona_note}"` : ""}`);
  console.log(`Enclave  : ${ws.enclave} (${adrCount} ADRs | ${preflightEnabled} preflight | scopes: [${payload.commit_scopes.join(",")}] | coauthor: ${payload.ai_coauthor})`);
  console.log(`Topology : ${topoStr}`);
  console.log(`Tickets  : ${activeTickets.length} open${payload.tickets_in_progress.length ? ` (${payload.tickets_in_progress.join(", ")})` : ""} · Board: loopcraft ui`);
  console.log(`Security : ${payload.security_ready} OSS (${secReady.join(",") || "none"}${secMissing.length ? ` | missing: ${secMissing.join(",")}` : ""})`);
  console.log(`Tokens   : Graphify=${payload.token_tools.graphify ? "on" : "off"} · RTK=${payload.token_tools.rtk ? "on" : "off"} · Subagents=${payload.subagents}`);
  console.log(`Ledger   : ${ledgerSummary}`);
  if (latestHandoff) {
    const blkCount = (latestHandoff.blockers || []).length;
    console.log(`Handoff  : ${latestHandoff.created_at} from ${latestHandoff.source_harness} (${blkCount} blocker${blkCount === 1 ? "" : "s"}) -> ${latestHandoff.handoff_md_path}`);
  }
  if (pendingSuggestions.length > 0) {
    console.log(`Sensing  : ${pendingSuggestions.length} untracked coding session(s) — promote via 'loopcraft sessions' or http://127.0.0.1:4318`);
  }
  if (routed) {
    console.log(`Skills   : mounted=[${routed.mounted.map(s => s.id).join(",")}] missing=[${routed.recommended_missing.map(s => s.id).join(",")}]`);
  }
}

function cmdPersona(args) {
  const sub = args[0] || "show";
  const { flags, positional } = parseFlags(args.slice(1));
  if (sub === "show") {
    const p = getActivePersona();
    for (const r of p.roles) {
      const mark = r.id === p.active_role_id ? "*" : " ";
      console.log(` ${mark} ${r.id.padEnd(22)} ${r.title} [${r.archetype} · ${r.work_mode} · ${r.default_profile}]${r.note ? ` — ${r.note}` : ""}`);
    }
    return;
  }
  if (sub === "add") {
    const role = upsertRole({
      id: flags.id,
      title: flags.title || positional.join(" "),
      archetype: flags.archetype || "fullstack",
      work_mode: flags.mode || "dayjob",
      default_profile: flags.profile,
      note: flags.note || ""
    });
    console.log(`✅ Saved and activated role '${role.id}': ${role.title} (${role.default_profile})`);
    return;
  }
  if (sub === "use") {
    const id = positional[0];
    const data = loadPersonas();
    if (!data.roles.some(r => r.id === id)) {
      console.error(`Error: role '${id}' not found.`);
      process.exit(1);
    }
    data.active_role_id = id;
    savePersonas(data);
    console.log(`✅ Switched active role to '${id}'`);
    return;
  }
  console.error("Usage: loopcraft persona <show|add|use> ...");
  process.exit(1);
}

function cmdSkills(args) {
  const sub = args[0] || "list";
  const { flags, positional } = parseFlags(args.slice(1));
  if (sub === "list") {
    const persona = getActivePersona().active;
    const scan = scanStackSignals(process.cwd());
    const recs = computeSkillRecommendations({ archetype: persona.archetype, signals: scan.signals });
    if (flags.json) return console.log(JSON.stringify(recs, null, 2));
    for (const r of recs) {
      const st = r.installed ? "✅" : (r.recommended ? "★ " : "· ");
      console.log(`  ${st} ${r.id.padEnd(32)} [${r.tier.padEnd(8)}] ${r.reason}`);
    }
    return;
  }
  if (sub === "install") {
    for (const id of positional) {
      const res = installSkillSafely(id);
      console.log(res.ok ? `✅ Installed & audited ${id}` : `⚠️  Failed installing ${id}: ${res.error || `exit ${res.exit_code}`}`);
      if (!res.ok) process.exitCode = 1;
    }
    return;
  }
  console.error("Usage: loopcraft skills <list|install> ...");
  process.exit(1);
}

function cmdTicket(args) {
  const sub = args[0] || "list";
  const { flags, positional } = parseFlags(args.slice(1));
  const ws = resolveWorkspace(process.cwd());
  const enc = flags.enclave || (ws.enclave !== "unbound" ? ws.enclave : "default");

  if (sub === "create") {
    const title = positional.join(" ").trim() || flags.title;
    if (!title) {
      console.error("Usage: loopcraft ticket create \"<title>\" [--column ready-for-dev] [--priority P1] [--external-ref PROJ-12] [--harness claude]");
      process.exit(1);
    }
    const repos = flags.repos ? String(flags.repos).split(",").map(s => s.trim()).filter(Boolean) : [];
    const detected = detectInitiatingHarness(process.env, process.argv, "cli");
    const t = createTicket(enc, {
      title,
      description: flags.desc || "",
      column: flags.column || "backlog",
      priority: flags.priority || "P2",
      type: flags.type || "feature",
      external_ref: flags["external-ref"] || "",
      repos,
      worktree: flags.worktree || "",
      harness: flags.harness || (HARNESS_META[detected] ? detected : ""),
      initiated_by: detected,
      atdd: Boolean(flags.atdd),
      proof_channels: flags["proof-channels"] ? String(flags["proof-channels"]).split(",").map(s => s.trim()).filter(Boolean) : []
    });
    if (flags.json) return console.log(JSON.stringify(t, null, 2));
    console.log(`✅ Created ${t.id} [${t.column_title}] (${enc}): ${t.title}`);
    return;
  }

  if (sub === "move") {
    const [id, ...colParts] = positional;
    const col = flags.column || colParts.join(" ");
    if (!id || !col) {
      console.error("Usage: loopcraft ticket move <ID> <column-id-or-title>");
      process.exit(1);
    }
    const t = updateTicket(enc, id, { column: col });
    if (flags.json) return console.log(JSON.stringify(t, null, 2));
    console.log(`✅ Moved ${t.id} -> ${t.column_title} (stage: ${t.stage})`);
    return;
  }

  if (sub === "edit") {
    const id = positional[0];
    if (!id) {
      console.error("Usage: loopcraft ticket edit <ID> [--title ...] [--worktree ...] [--harness ...] [--proof ...]");
      process.exit(1);
    }
    const patch = {};
    if (flags.title) patch.title = flags.title;
    if (flags.desc) patch.description = flags.desc;
    if (flags.priority) patch.priority = flags.priority;
    if (flags.worktree) patch.worktree = flags.worktree;
    if (flags.harness) patch.harness = flags.harness;
    if (flags.proof) patch.proof_slug = flags.proof;
    if (flags["approve-contract"]) patch.test_contract_approved = true;
    const t = updateTicket(enc, id, patch);
    console.log(`✅ Updated ${t.id}`);
    return;
  }

  if (sub === "clarify") {
    const id = positional[0] || flags.ticket;
    if (!id) {
      console.error("Usage: loopcraft ticket clarify <ID> --why \"...\" --boundaries \"...\" --edge-cases \"...\" [--clear]");
      process.exit(1);
    }
    const t = clarifyTicket(enc, id, {
      why: flags.why || "",
      boundaries: flags.boundaries || "",
      edge_cases: flags["edge-cases"] || "",
      clear: flags.clear !== false
    });
    if (flags.json) return console.log(JSON.stringify(t, null, 2));
    console.log(`✅ Clarified ${t.id} (status: ${t.clarification_status})`);
    return;
  }

  if (sub === "red-check") {
    const id = positional[0] || flags.ticket;
    if (!id) {
      console.error("Usage: loopcraft ticket red-check <ID> --cmd \"<failing-test-cmd>\" [--log \"...\"]");
      process.exit(1);
    }
    const wsEnc = resolveEnclaveWorkspace(enc, process.cwd());
    const t = recordRedCheck(enc, id, {
      cmd: flags.cmd || "",
      log: flags.log || "",
      repoDir: flags.repo || wsEnc.workspace_path || process.cwd()
    });
    if (flags.json) return console.log(JSON.stringify(t, null, 2));
    console.log(`✅ Recorded failing Red check for ${t.id} (tdd_red_verified=${t.tdd_red_verified})`);
    return;
  }

  if (sub === "delete") {
    const id = positional[0];
    deleteTicket(enc, id);
    console.log(`✅ Deleted ${id}`);
    return;
  }

  if (sub === "list") {
    const tickets = listTickets(enc);
    if (flags.json) return console.log(JSON.stringify(tickets, null, 2));
    if (!tickets.length) {
      console.log(`No tickets in enclave '${enc}'. Create one with 'loopcraft ticket create "..."' or open 'loopcraft board'.`);
      return;
    }
    for (const t of tickets) {
      console.log(`  ${t.id.padEnd(8)} [${t.column_title.padEnd(21)}] (${t.priority}) ${t.title}${t.proof_slug ? ` [proof:${t.proof_slug}]` : ""}`);
    }
    return;
  }

  console.error("Usage: loopcraft ticket <create|list|move|edit|clarify|red-check|delete> ...");
  process.exit(1);
}

async function cmdBoard(args) {
  const sub = args[0] || "open";
  const { flags, positional } = parseFlags(args.slice(1));
  const ws = resolveWorkspace(process.cwd());
  const enc = flags.enclave || (ws.enclave !== "unbound" ? ws.enclave : "default");

  if (sub === "open") {
    const port = Number(flags.port || 4318);
    await startControlPlane({ port, openBrowser: !flags["no-open"], defaultCwd: process.cwd() });
    return;
  }
  if (sub === "columns") {
    const b = getBoard(enc);
    if (flags.json) return console.log(JSON.stringify(b.columns, null, 2));
    for (const c of b.columns) {
      console.log(`  - ${c.id.padEnd(18)} "${c.title}" -> hook:${c.stage}`);
    }
    return;
  }
  if (sub === "add-col") {
    const title = positional.join(" ").trim() || flags.title;
    const stage = flags.stage || "active";
    const b = addBoardColumn(enc, { title, stage });
    console.log(`✅ Added column '${title}' (hook: ${stage}) to enclave '${enc}' (${b.columns.length} columns)`);
    return;
  }
  if (sub === "rename-col") {
    const [colId, ...restTitle] = positional;
    const newTitle = flags.title || restTitle.join(" ");
    renameBoardColumn(enc, colId, newTitle);
    console.log(`✅ Renamed column '${colId}' -> '${newTitle}'`);
    return;
  }
  if (sub === "remove-col") {
    const colId = positional[0];
    removeBoardColumn(enc, colId);
    console.log(`✅ Removed column '${colId}'`);
    return;
  }
  console.error("Usage: loopcraft board <open|columns|add-col|rename-col|remove-col> ...");
  process.exit(1);
}

function cmdHud() {
  // Compatible with Claude Code statusLine JSON on stdin or standalone terminal invocation
  let stdinJson = null;
  if (!process.stdin.isTTY) {
    try {
      const raw = fs.readFileSync(0, "utf8");
      if (raw.trim()) stdinJson = JSON.parse(raw);
    } catch {}
  }
  const cwd = stdinJson?.workspace?.current_dir || process.cwd();
  const ws = resolveWorkspace(cwd);
  const tickets = listTickets(ws.enclave);
  const active = tickets.find(t => t.stage === "active") || tickets.find(t => t.stage === "ready");
  const tkPart = active ? ` │ Ticket: ${active.id} (${active.column_title})` : ` │ Open: ${tickets.filter(t => t.stage !== "done").length}`;
  const pct = stdinJson?.context_window?.used_percentage;
  const ctxPart = typeof pct === "number" ? ` │ Ctx: ${Math.round(pct)}%` : "";
  console.log(`[LoopCraft ${ws.level} · ${ws.enclave}]${tkPart}${ctxPart}`);
}

// ── Task Ledger, Pivot Breaker, Enclave, Preflight, Session, Doctor, Uninstall ──
function cmdTask(args) {
  const sub = args[0];
  const { flags, positional } = parseFlags(args.slice(1));
  const tPath = path.join(process.cwd(), ".loop", "tasks.json");

  if (sub === "init") {
    const slug = positional[0];
    if (!slug) {
      console.error("Usage: loopcraft task init <slug> [--summary \"...\"]");
      process.exit(1);
    }
    writeJson(tPath, { version: "6.0", slug, summary: flags.summary || slug, created_at: new Date().toISOString(), tasks: [] });
    console.log(`✅ Initialized JSON task ledger: .loop/tasks.json (${slug})`);
    return;
  }
  if (!fs.existsSync(tPath)) {
    console.error("Error: .loop/tasks.json not found. Run 'loopcraft task init <slug>' first.");
    process.exit(1);
  }
  const doc = JSON.parse(fs.readFileSync(tPath, "utf8"));
  if (sub === "add") {
    const title = positional.join(" ").trim();
    if (!title) {
      console.error("Usage: loopcraft task add <title> [--wave 1]");
      process.exit(1);
    }
    const id = `T${doc.tasks.length + 1}`;
    doc.tasks.push({ id, wave: Number(flags.wave || 1), title, verify: flags.verify || "", status: "pending", evidence: "", updated_at: new Date().toISOString() });
    writeJson(tPath, doc);
    console.log(`✅ Added ${id} (wave ${flags.wave || 1}): ${title}`);
    return;
  }
  if (sub === "pass" || sub === "fail" || sub === "start") {
    const id = positional[0];
    const task = doc.tasks.find(t => t.id === id);
    if (!task) {
      console.error(`Error: task '${id}' not found.`);
      process.exit(1);
    }
    const nextStatus = sub === "pass" ? "passed" : (sub === "fail" ? "failed" : "in_progress");
    if (sub === "pass" && !flags.evidence) {
      console.error("Error: 'loopcraft task pass <id> --evidence \"...\"' requires verification evidence.");
      process.exit(1);
    }
    task.status = nextStatus;
    if (flags.evidence) task.evidence = String(flags.evidence);
    task.updated_at = new Date().toISOString();
    writeJson(tPath, doc);
    console.log(`✅ ${id} -> ${nextStatus}${task.evidence ? ` (${task.evidence})` : ""}`);
    return;
  }
  if (sub === "list") {
    for (const t of doc.tasks) {
      console.log(`  [${t.status.padEnd(11)}] ${t.id} (W${t.wave}) ${t.title}${t.evidence ? ` — ${t.evidence}` : ""}`);
    }
    return;
  }
  console.error("Usage: loopcraft task <init|add|start|pass|fail|list>");
  process.exit(1);
}

function normalizeError(msg) {
  return String(msg || "")
    .toLowerCase()
    .replace(/\b\d{4}-\d{2}-\d{2}[t ]\d{2}:\d{2}:\d{2}(\.\d+)?z?\b/g, "<ts>")
    .replace(/0x[0-9a-f]+/g, "<hex>")
    .replace(/\b\d+ms\b/g, "<dur>")
    .replace(/\s+/g, " ")
    .trim();
}

function cmdPivot(args) {
  const { flags } = parseFlags(args);
  if (!flags.gate || !flags.error) {
    console.error("Usage: loopcraft pivot --gate <name> --error \"<message>\"");
    process.exit(1);
  }
  const maxRepeats = Number(flags["max-repeats"] || 2);
  const maxIterations = Number(flags["max-iterations"] || 5);
  const loopDir = path.join(process.cwd(), ".loop");
  ensureDir(loopDir);

  const norm = normalizeError(flags.error);
  const sig = crypto.createHash("sha256").update(`${flags.gate}:${norm}`).digest("hex").slice(0, 16);
  const histPath = path.join(loopDir, "attempts.json");
  const hist = readJsonSafe(histPath, { attempts: [] });
  hist.attempts.push({ ts: new Date().toISOString(), gate: String(flags.gate), sig, error: String(flags.error).slice(0, 240) });
  writeJson(histPath, hist);
  fs.appendFileSync(path.join(loopDir, "attempts.log"), `[${hist.attempts.length}] gate=${flags.gate} sig=${sig} err=${String(flags.error).replace(/\s+/g, " ").slice(0, 160)}\n`, "utf8");

  let consecutive = 0;
  for (let i = hist.attempts.length - 1; i >= 0; i--) {
    if (hist.attempts[i].sig === sig) consecutive++;
    else break;
  }
  const total = hist.attempts.length;
  if (consecutive >= maxRepeats || total >= maxIterations) {
    const reason = consecutive >= maxRepeats ? `Same failure signature (${sig}) repeated ${consecutive}x in a row` : `Max iterations (${total}/${maxIterations}) reached`;
    console.log(JSON.stringify({ status: "PIVOT_REQUIRED", reason, sig, consecutive, total }, null, 2));
    process.exit(42);
  }
  console.log(JSON.stringify({ status: "RETRY_ALLOWED", sig, consecutive, total }, null, 2));
}

function cmdEnclave(args) {
  const sub = args[0];
  if (sub === "list") {
    const wsData = loadWorkspaces();
    if (!(wsData.workspaces || []).length) {
      console.log("No enclaves bound yet. Use 'loopcraft enclave add <name> --path <dir>' or 'loopcraft ui'.");
      return;
    }
    for (const w of wsData.workspaces) {
      console.log(`  - ${w.enclave.padEnd(16)} profile=${w.profile} path=${w.path} scopes=[${(w.commit_conventions?.known_scopes || []).join(",")}] coauthor=${w.commit_conventions?.ai_coauthor || "omit"}`);
    }
    return;
  }
  if (sub !== "add") {
    console.error("Usage: loopcraft enclave <add|list> ...");
    process.exit(1);
  }
  const { flags, positional } = parseFlags(args.slice(1));
  const name = positional[0];
  if (!name || !flags.path) {
    console.error("Error: <name> and --path <dir> are required.");
    process.exit(1);
  }
  const scopes = flags.scope ? String(flags.scope).split(",").map(s => s.trim()).filter(Boolean) : [];
  const entry = bindEnclave({
    name,
    targetPath: flags.path,
    profile: flags.profile || "governed",
    scopes,
    coauthor: flags.coauthor || "omit",
    ticketPrefix: flags["ticket-prefix"] || "",
    vpnUrl: flags["vpn-url"] || ""
  });
  console.log(`✅ Enclave '${entry.enclave}' bound to ${entry.path} (profile: ${entry.profile}, prefix: ${entry.commit_conventions.ticket_prefix}, coauthor: ${entry.commit_conventions.ai_coauthor})`);
}

function cmdSession(args) {
  const { flags, positional } = parseFlags(args);
  const action = positional[0];
  if (!action || args.includes("--help") || args.includes("-h") || Boolean(flags.help)) {
    console.log("Usage: loopcraft session <start|stop> [--enclave <name>] [--all]");
    if (args.includes("--help") || args.includes("-h") || Boolean(flags.help)) return;
    process.exit(1);
  }
  const loopDir = path.join(process.cwd(), ".loop");
  const marker = path.join(loopDir, "session.active");
  const ws = resolveWorkspace(process.cwd());
  const enc = flags.enclave || (ws.enclave !== "unbound" ? ws.enclave : "default");
  if (action === "start") {
    ensureDir(loopDir);
    fs.writeFileSync(marker, new Date().toISOString() + "\n", "utf8");
    const excludeFile = path.join(process.cwd(), ".git", "info", "exclude");
    if (fs.existsSync(path.dirname(excludeFile))) {
      const existing = fs.existsSync(excludeFile) ? fs.readFileSync(excludeFile, "utf8") : "";
      if (!existing.split(/\r?\n/).includes(".loop/")) fs.appendFileSync(excludeFile, "\n.loop/\n", "utf8");
    }
    try {
      const harness = detectInitiatingHarness(process.env, process.argv, "cli");
      recordTelemetryEvent({
        kind: "session_start",
        enclave: enc,
        repo: path.basename(process.cwd()),
        cwd: process.cwd(),
        harness,
        initiated_by: harness,
        status: "active",
        summary: `Started LoopCraft session in ${path.basename(process.cwd())}`
      });
    } catch {}
    console.log(`✅ LoopCraft session active (${marker})`);
  } else if (action === "stop") {
    let curDir = canonicalPath(process.cwd());
    while (curDir) {
      const candMarker = path.join(curDir, ".loop", "session.active");
      if (fs.existsSync(candMarker)) {
        try { fs.unlinkSync(candMarker); } catch {}
      }
      if (fs.existsSync(path.join(curDir, ".git"))) break;
      const parent = path.dirname(curDir);
      if (parent === curDir) break;
      curDir = parent;
    }
    try {
      const harness = detectInitiatingHarness(process.env, process.argv, "cli");
      const stopped = stopActiveSessions({
        enclave: enc,
        repo: path.basename(process.cwd()),
        cwd: process.cwd(),
        harness,
        all: Boolean(flags.all)
      });
      console.log(`✅ LoopCraft session stopped (${stopped.closed_count} closed, ${stopped.remaining_active} active)`);
      return;
    } catch {}
    console.log("✅ LoopCraft session stopped");
  } else {
    console.error("Usage: loopcraft session <start|stop>");
    process.exit(1);
  }
}

function cmdIntake(args) {
  const { flags, positional } = parseFlags(args);
  const promptText = positional.join(" ").trim() || String(flags.prompt || flags.text || "").trim();
  if (!promptText) {
    console.error("Usage: loopcraft intake \"<prompt>\" [--enclave <name>] [--harness <h>] [--json]");
    process.exit(1);
  }
  const ws = resolveWorkspace(process.cwd());
  const enc = flags.enclave || (ws.enclave !== "unbound" ? ws.enclave : "");
  const res = smartIntakeTicket(promptText, {
    enclave: enc,
    defaultHarness: flags.harness || "",
    initiatedBy: detectInitiatingHarness(process.env, process.argv, "cli")
  });
  if (flags.json) return console.log(JSON.stringify(res, null, 2));
  console.log(`✅ Routed ${res.ticket.id} [${res.ticket.column_title} · ${res.ticket.priority} · ${res.ticket.type}] -> enclave '${res.routing.enclave}': ${res.ticket.title}`);
}

function cmdSessions(args) {
  const { flags, positional } = parseFlags(args);
  if (flags.promote || positional[0] === "promote") {
    const id = flags.promote && flags.promote !== true ? flags.promote : positional[1];
    if (!id) {
      console.error("Usage: loopcraft sessions --promote <session-id> [--enclave <name>] [--json]");
      process.exit(1);
    }
    const res = promoteSessionToTicket(id, flags.enclave ? { enclave: flags.enclave } : {});
    if (flags.json) return console.log(JSON.stringify(res, null, 2));
    console.log(`✅ Promoted session ${id} -> ${res.ticket.id} (${res.ticket.title})`);
    return;
  }
  const sessions = listSessions({ enclave: flags.enclave || "", limit: Number(flags.limit || 15) });
  if (flags.json) return console.log(JSON.stringify(sessions, null, 2));
  if (!sessions.length) {
    console.log("No tracked sessions yet. Sessions auto-record while LoopCraft hooks or CLI sessions are active.");
    return;
  }
  for (const s of sessions) {
    const badge = s.ticket_id ? `[${s.ticket_id}]` : (s.suggest_ticket ? "[suggest-ticket]" : `[${s.status}]`);
    console.log(`  ${s.id.padEnd(16)} ${s.harness.padEnd(12)} ${s.enclave.padEnd(12)} ${badge.padEnd(16)} ${s.summary}`);
  }
}

function cmdTelemetry(args) {
  const sub = args[0] || "summary";
  const { flags } = parseFlags(args.slice(1));
  const ws = resolveWorkspace(process.cwd());
  const enc = flags.enclave || (ws.enclave !== "unbound" ? ws.enclave : "default");
  if (sub === "log") {
    const files = flags.files ? String(flags.files).split(",").map(s => s.trim()).filter(Boolean) : [];
    const harness = detectInitiatingHarness(process.env, process.argv, "cli");
    const res = recordTelemetryEvent({
      kind: flags.kind || "tool",
      harness,
      initiated_by: harness,
      enclave: enc,
      repo: flags.repo || path.basename(process.cwd()),
      cwd: process.cwd(),
      tokens_in: Number(flags["tokens-in"] || 0),
      tokens_out: Number(flags["tokens-out"] || 0),
      tokens_saved: Number(flags["tokens-saved"] || 0),
      files,
      summary: flags.summary || ""
    });
    if (flags.json) return console.log(JSON.stringify(res, null, 2));
    console.log(`✅ Logged telemetry event ${res.event.id} (${res.event.harness}, ${res.event.tokens_in + res.event.tokens_out} tokens, $${res.event.cost_usd.toFixed(4)})`);
    return;
  }
  const dash = computeDashboardMetrics(enc);
  if (flags.json) return console.log(JSON.stringify(dash, null, 2));
  const ts = dash.tokens_spend;
  console.log(`Mission Control Telemetry (${dash.enclave}):`);
  console.log(`  Tokens  : ${ts.total_tokens.toLocaleString()} total (${ts.tokens_saved.toLocaleString()} saved, ${ts.savings_pct}%)`);
  console.log(`  Spend   : $${ts.estimated_spend_usd.toFixed(2)} est · $${ts.estimated_savings_usd.toFixed(2)} saved`);
  console.log(`  Board   : ${dash.board_flow.done}/${dash.board_flow.total} done (${dash.board_flow.completion_rate}%) · ${dash.board_flow.in_flight} in flight`);
  console.log(`  Stalled : ${dash.stalled_projects.length} project(s) nudged`);
}

async function checkTcp(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const sock = new net.Socket();
    let done = false;
    const finish = (ok, err) => {
      if (done) return;
      done = true;
      sock.destroy();
      resolve({ ok, error: err || "" });
    };
    sock.setTimeout(timeoutMs);
    sock.once("connect", () => finish(true, ""));
    sock.once("timeout", () => finish(false, "ETIMEDOUT"));
    sock.once("error", (e) => finish(false, e.code || e.message));
    sock.connect(port, host);
  });
}

function collectMultiFlag(args, name) {
  const values = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === `--${name}` && i + 1 < args.length && !args[i + 1].startsWith("--")) {
      values.push(args[i + 1]);
      i++;
    } else if (args[i].startsWith(`--${name}=`)) {
      values.push(args[i].slice(name.length + 3));
    }
  }
  return values;
}

function cmdHandoff(args) {
  const sub = (args[0] && !args[0].startsWith("--")) ? args[0] : "show";
  const restArgs = (args[0] && !args[0].startsWith("--")) ? args.slice(1) : args;
  const { flags } = parseFlags(restArgs);
  const targetDir = flags.path ? canonicalPath(flags.path) : process.cwd();
  const ws = flags.enclave ? resolveEnclaveWorkspace(flags.enclave, targetDir) : resolveWorkspace(targetDir);
  const enclave = String(flags.enclave || (ws.enclave !== "unbound" ? ws.enclave : "default"));

  if (sub === "create") {
    const blockers = collectMultiFlag(restArgs, "blocker");
    const nextSteps = collectMultiFlag(restArgs, "next");
    const exportFlag = flags.export === true
      ? (flags.ticket ? String(flags.ticket).toLowerCase() : enclave)
      : (typeof flags.export === "string" ? flags.export : "");
    const snap = generateHandoffSnapshot({
      enclave,
      ticketId: flags.ticket || "",
      repoDir: flags.path ? targetDir : (ws.workspace_path || targetDir),
      sourceHarness: flags.harness || detectInitiatingHarness(process.env, process.argv, "cli"),
      note: typeof flags.note === "string" ? flags.note : "",
      blockers,
      nextSteps,
      exportSlug: exportFlag
    });
    if (flags.json) return console.log(JSON.stringify(snap, null, 2));
    console.log(`✅ Created Session CV Handoff for '${snap.enclave}'`);
    console.log(`   JSON : ${snap.handoff_json_path}`);
    console.log(`   MD   : ${snap.handoff_md_path}`);
    if (snap.export_path) console.log(`   Export: ${snap.export_path}`);
    console.log(`\n${snap.resume_prompt}`);
    return;
  }

  const latest = loadLatestHandoff(enclave);
  if (!latest) {
    if (flags.json) return console.log(JSON.stringify({ ok: false, enclave, error: "No handoff recorded yet." }, null, 2));
    console.error(`No handoff recorded yet for enclave '${enclave}'. Run 'loopcraft handoff create --enclave ${enclave}'.`);
    process.exit(1);
  }

  if (sub === "show") {
    if (flags.json) return console.log(JSON.stringify(latest, null, 2));
    console.log(latest.markdown);
    return;
  }

  if (sub === "resume") {
    const target = typeof flags.target === "string" ? flags.target : "";
    const prompt = buildHandoffResumePrompt(latest, target);
    if (flags.run) {
      if (!target) {
        console.error("--run requires --target <claude|gemini|codex>");
        process.exit(1);
      }
      const res = runHeadlessHarness(target, prompt, { cwd: latest.repo_dir || targetDir });
      if (flags.json) return console.log(JSON.stringify({ ...res, enclave, prompt }, null, 2));
      if (!res.ok) {
        console.error(res.remediation || res.stderr || "Headless handoff delegation failed.");
        process.exit(res.exit_code || 1);
      }
      console.log(res.stdout);
      return;
    }
    if (flags.json) {
      return console.log(JSON.stringify({ ok: true, enclave, target: target || null, prompt, handoff_md_path: latest.handoff_md_path }, null, 2));
    }
    console.log(target ? renderHandoffMarkdown(latest, target) : prompt);
    return;
  }

  console.error(`Unknown handoff subcommand '${sub}'. Use: create | show | resume`);
  process.exit(1);
}

async function cmdMcp(args) {
  const sub = (args[0] && !args[0].startsWith("--")) ? args[0] : "serve";
  const restArgs = (args[0] && !args[0].startsWith("--")) ? args.slice(1) : args;
  const { flags } = parseFlags(restArgs);
  if (flags.help || sub === "help") {
    console.log(`LoopCraft OL — MCP Server & Client Snippets
Usage:
  loopcraft mcp                                 Start zero-dependency stdio JSON-RPC MCP server
  loopcraft mcp config [--client claude|gemini|codex|antigravity]  Print zero-secret MCP client config`);
    return;
  }
  if (sub === "config") {
    console.log(renderMcpClientConfig(typeof flags.client === "string" ? flags.client : "all"));
    return;
  }
  if (sub !== "serve") {
    console.error(`Unknown mcp subcommand '${sub}'. Use: loopcraft mcp | loopcraft mcp config`);
    process.exit(1);
  }
  await startMcpStdioServer({ cwd: process.cwd() });
}

async function cmdPreflight(args) {
  const enclave = args[0];
  if (!enclave || enclave === "unbound") {
    console.log(JSON.stringify({ status: "OK", enclave: enclave || "none", checks_run: 0 }));
    return;
  }
  const pfPath = path.join(getEnclaveDir(enclave), "preflight.json");
  if (!fs.existsSync(pfPath)) {
    console.log(JSON.stringify({ status: "OK", enclave, checks_run: 0 }));
    return;
  }
  const pf = readJsonSafe(pfPath, { checks: [] });
  const enabledChecks = (pf.checks || []).filter(c => c.enabled);
  const failures = [];
  for (const c of enabledChecks) {
    const timeoutMs = (c.timeout_seconds || 4) * 1000;
    if (c.target && (c.type === "http" || c.type === "tcp_or_http")) {
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), timeoutMs);
        const res = await fetch(c.target, { method: "HEAD", signal: ctrl.signal });
        clearTimeout(t);
        if (res.status === 403 || res.status >= 500) {
          failures.push({ id: c.id, name: c.name, reason: `HTTP ${res.status}`, prompt_message: c.prompt_message });
        }
      } catch (e) {
        failures.push({ id: c.id, name: c.name, reason: e.cause?.code || e.name || String(e), prompt_message: c.prompt_message });
      }
    } else if (c.host && c.port) {
      const r = await checkTcp(c.host, Number(c.port), timeoutMs);
      if (!r.ok) failures.push({ id: c.id, name: c.name, reason: r.error, prompt_message: c.prompt_message });
    }
  }
  if (failures.length > 0) {
    console.log(JSON.stringify({ status: "ENVIRONMENT_PREREQ_MISSING", enclave, failures }, null, 2));
    process.exit(3);
  }
  console.log(JSON.stringify({ status: "OK", enclave, checks_run: enabledChecks.length }));
}

function cmdDoctor() {
  const groups = [
    ["Core Runtime:", [["node", "Node.js >=18"], ["python3", "Python 3"], ["git", "Git"]]],
    ["Tier-1 Local OSS Security Scanners:", [["gitleaks", "Secret detection"], ["opengrep", "OSS SAST"], ["trivy", "SCA + IaC"], ["osv-scanner", "Lockfile CVEs"]]],
    ["Token Optimization Stack:", [["rtk", "Rust Token Killer"], ["graphify", "Local AST knowledge graph"], ["headroom", "Optional local proxy"]]]
  ];
  console.log(`LoopCraft OL v${getOsVersion()} — Workstation Health Check (loopcraft doctor)`);
  for (const [title, items] of groups) {
    console.log(`\n${title}`);
    for (const [bin, desc] of items) {
      let ok = hasBin(bin);
      let label = bin;
      if (!ok && bin === "opengrep" && hasBin("semgrep")) { ok = true; label = "semgrep (fallback)"; }
      if (!ok && bin === "graphify" && findInstalledSkillDirs().has("graphify")) { ok = true; label = "graphify (skill)"; }
      console.log(`  ${ok ? "✅" : "⚠️ "} ${label.padEnd(26)} ${desc}`);
    }
  }
  console.log(`\nDetected Agent Harnesses (Delegated Local CLI Auth — 0 Stored Keys):`);
  const probe = probeEnvironment();
  for (const rt of probe.runtimes || []) {
    const icon = rt.bin_found ? "✅" : "⚠️ ";
    const loc = rt.bin_found
      ? `${rt.bin_path}${rt.version ? ` (${rt.version})` : ""}`
      : (rt.config_exists ? `config only (${rt.config_dir})` : "missing");
    const headlessNote = rt.headless_supported && rt.headless_cmd ? `headless: ${rt.headless_cmd}` : "IDE host";
    console.log(`  ${icon} ${rt.name.padEnd(14)} ${loc} | agents: ${rt.agent_dir} | ${headlessNote}`);
  }
  console.log(`\nLoopCraft v${getOsVersion()} Wiring:`);
  for (const p of [
    path.join(LC_HOME, "skills", "loopcraft", "SKILL.md"),
    path.join(LC_HOME, "agents.json"),
    path.join(USER_HOME, "persona.json"),
    path.join(HOME, ".claude", "agents", "loopcraft-reviewer.md"),
    path.join(HOME, ".gemini", "config", "agents", "loopcraft-reviewer.md"),
    path.join(HOME, ".agents", "agents", "loopcraft-reviewer.md"),
    path.join(HOME, ".codex", "agents", "loopcraft-reviewer.toml")
  ]) {
    console.log(`  ${fs.existsSync(p) ? "✅" : "❌"} ${p}`);
  }
}

function cmdWorktree(args) {
  const { flags, positional } = parseFlags(args);
  const ticketId = positional[0] || flags.ticket;
  if (!ticketId) {
    console.error("Usage: loopcraft worktree <ticket-id> [--enclave <name>] [--repo <dir>]");
    process.exit(1);
  }
  const repoDir = flags.repo ? canonicalPath(flags.repo) : process.cwd();
  const ws = resolveWorkspace(repoDir);
  const enc = flags.enclave || (ws.enclave !== "unbound" ? ws.enclave : undefined);
  const res = createTicketWorktree(enc, ticketId, repoDir);
  if (flags.json) return console.log(JSON.stringify(res, null, 2));
  console.log(`✅ Worktree ready: ${res.worktree_path} (branch ${res.branch})`);
  console.log(`   Ticket ${res.ticket.id} -> stage=${res.ticket.stage}, worktree=${res.worktree}${res.env_copied ? " (.env copied from .env.example)" : ""}`);
}

function cmdBrain(args) {
  const sub = args[0] || "distill";
  const { flags, positional } = parseFlags(args.slice(1));
  const repoDir = flags.repo ? canonicalPath(flags.repo) : process.cwd();
  const ws = resolveWorkspace(repoDir);
  const enc = flags.enclave || (ws.enclave !== "unbound" ? ws.enclave : "default");
  if (sub === "distill") {
    const out = distillEnclaveBrain({
      enclave: enc,
      ticketId: flags.ticket || "",
      repoDir: resolveEnclaveWorkspace(enc, repoDir).workspace_path || repoDir
    });
    if (flags.json) return console.log(JSON.stringify(out, null, 2));
    console.log(out.added_count
      ? `✅ Distilled ${out.added_count} ADR lesson(s) into ${out.decisions_path}:\n` + out.entries.map(e => `  - ${e}`).join("\n")
      : `ℹ️  No new ADR lessons to distill for enclave '${enc}'.`);
    return;
  }
  if (sub === "remember") {
    const text = flags.fact || flags.text || positional.join(" ") || (typeof flags.json === "string" ? flags.json : "");
    if (!text) {
      console.error("Usage: loopcraft brain remember [--tag design|arch|blocker|note] [--enclave <name>] \"<fact>\"");
      process.exit(1);
    }
    const out = rememberBrainFact({
      enclave: enc,
      tag: flags.tag || "note",
      text,
      sourceHarness: flags.harness || "cli"
    });
    if (flags.json) {
      console.log(JSON.stringify(out, null, 2));
    } else {
      console.log(`Remembered [${out.tag}] in ${out.file} (${out.enclave}): ${out.entry}`);
    }
    return;
  }
  if (sub === "search") {
    const query = flags.query || positional.join(" ") || (typeof flags.json === "string" ? flags.json : "");
    if (!query) {
      console.error("Usage: loopcraft brain search [--enclave <name>] [--json] \"<query>\"");
      process.exit(1);
    }
    const out = searchBrainMemory({ enclave: enc, query });
    if (flags.json) {
      console.log(JSON.stringify(out, null, 2));
    } else if (!out.matches.length) {
      console.log(`No matches in ${enc} brain memory for "${query}".`);
    } else {
      for (const m of out.matches) {
        console.log(`${m.file}:${m.line}  ${m.text}`);
      }
    }
    return;
  }
  console.error("Usage: loopcraft brain <distill|remember|search> [--enclave <name>] [--tag <tag>] [--ticket <id>] [--repo <dir>]");
  process.exit(1);
}

function cmdSkill(args) {
  const sub = args[0] || "list";
  const { flags, positional } = parseFlags(args.slice(1));
  if (sub === "list") {
    const skills = listUserSkills();
    if (flags.json) {
      console.log(JSON.stringify({ ok: true, skills }, null, 2));
      return;
    }
    console.log("Central Skill Library (~/.loopcraft/user/skills/):");
    if (!skills.length) {
      console.log("  (no user skills yet — add one with `loopcraft skill add <name> --content \"...\"`)");
      return;
    }
    for (const s of skills) {
      const states = Object.entries(s.harnesses).map(([h, on]) => `${h}:${on ? "on" : "off"}`).join(" ");
      console.log(`  - ${s.name}  [${states}]${s.description ? `  ${s.description}` : ""}`);
    }
    return;
  }
  if (sub === "add") {
    const name = positional[0] || flags.name;
    if (!name) {
      console.error("Usage: loopcraft skill add <name> [--file <path> | --content \"...\"] [--description \"...\"]");
      process.exit(1);
    }
    let content = flags.content || "";
    if (flags.file) {
      const fp = path.resolve(flags.file);
      if (!fs.existsSync(fp)) {
        console.error(`Skill source file not found: ${fp}`);
        process.exit(1);
      }
      content = fs.readFileSync(fp, "utf8");
    }
    const out = addUserSkill({ name, content, description: flags.description || "" });
    if (flags.json) console.log(JSON.stringify(out, null, 2));
    else console.log(`Added skill '${out.name}' (${out.path}) and synced to enabled harnesses.`);
    return;
  }
  if (sub === "toggle") {
    const name = positional[0] || flags.name;
    const harness = flags.harness || "all";
    const enabled = flags.off ? false : true;
    if (!name) {
      console.error("Usage: loopcraft skill toggle <name> --harness <claude|gemini|antigravity|codex|all> [--on|--off]");
      process.exit(1);
    }
    const out = toggleUserSkill({ name, harness, enabled });
    if (flags.json) console.log(JSON.stringify(out, null, 2));
    else console.log(`Skill '${out.name}' (${out.harness} -> ${out.enabled ? "on" : "off"}) synced.`);
    return;
  }
  console.error("Usage: loopcraft skill <list|add|toggle>");
  process.exit(1);
}

function cmdGoal(args) {
  const sub = args[0] || "list";
  const { flags, positional } = parseFlags(args.slice(1));
  const ws = resolveWorkspace(process.cwd());
  const defaultEnc = flags.enclave !== undefined
    ? flags.enclave
    : (ws.enclave !== "unbound" ? ws.enclave : "");

  if (sub === "list") {
    const goals = listGoals({
      enclave: flags.enclave ? String(flags.enclave) : "",
      status: flags.status ? String(flags.status) : ""
    });
    const summary = computeGoalsSummary(goals);
    if (flags.json) {
      console.log(JSON.stringify({ summary, goals }, null, 2));
      return;
    }
    if (!goals.length) {
      console.log("No goals yet. Create one with: loopcraft goal create \"<title>\" --target <YYYY-MM-DD>");
      return;
    }
    console.log(`Goals (${summary.active} active, ${summary.completed} completed, ${summary.overdue} overdue, ${summary.stalled} stalled)`);
    for (const g of goals) {
      const budgetStr = g.budget_cap_usd !== null ? ` · $${g.spent_usd.toFixed(2)}/$${g.budget_cap_usd.toFixed(2)}` : "";
      const dueStr = g.target_date ? ` · due ${g.target_date}` : "";
      console.log(`  [${g.pace_status}] ${g.id} — ${g.title} (${g.progress_pct}%, ${g.target_type}${dueStr}${budgetStr})`);
    }
    return;
  }

  if (sub === "create") {
    const title = positional.join(" ").trim() || String(flags.title || "").trim();
    const goal = createGoal({
      title,
      summary: flags.summary || "",
      kind: flags.kind || "mvp",
      target_type: flags["target-type"] || flags.type || undefined,
      target_path: flags.path || "",
      enclave: defaultEnc,
      start_date: flags.start || flags["start-date"] || undefined,
      target_date: flags.target || flags.due || flags["target-date"] || "",
      autonomy_mode: flags.autonomy || flags.mode || "milestone",
      profile: flags.profile || (ws.profile || "governed"),
      budget_cap_usd: flags.budget !== undefined ? flags.budget : (flags["budget-cap"] !== undefined ? flags["budget-cap"] : null),
      stale_after_days: flags["stale-days"] || 7
    });
    if (flags.json) {
      console.log(JSON.stringify(goal, null, 2));
      return;
    }
    console.log(`✅ Created goal ${goal.id}: ${goal.title} (${goal.target_type}, ${goal.autonomy_mode}, profile: ${goal.profile})`);
    return;
  }

  if (sub === "show") {
    const goal = getGoal(positional[0] || "");
    if (!goal) {
      console.error(`Goal '${positional[0] || ""}' not found.`);
      process.exit(1);
    }
    if (flags.json) {
      console.log(JSON.stringify(goal, null, 2));
      return;
    }
    console.log(`${goal.id} — ${goal.title}`);
    console.log(`  Status: ${goal.status} (${goal.pace_status}) · Progress: ${goal.progress_pct}% (${goal.milestones_done}/${goal.milestones_total})`);
    console.log(`  Target: ${goal.target_type}${goal.target_path ? ` (${goal.target_path})` : ""} · Enclave: ${goal.enclave || "none"}`);
    console.log(`  Timeline: ${goal.start_date} -> ${goal.target_date || "unset"} · Autonomy: ${goal.autonomy_mode} · Profile: ${goal.profile}`);
    if (goal.budget_cap_usd !== null) console.log(`  Budget: $${goal.spent_usd.toFixed(2)} / $${goal.budget_cap_usd.toFixed(2)}`);
    for (const m of goal.milestones) {
      console.log(`  [${m.status}] ${m.id} (${m.category}) ${m.title}${m.ticket_id ? ` -> ${m.ticket_id}` : ""}`);
    }
    return;
  }

  if (sub === "update") {
    const id = positional[0] || "";
    const patch = {};
    if (flags.title !== undefined) patch.title = flags.title;
    if (flags.summary !== undefined) patch.summary = flags.summary;
    if (flags.status !== undefined) patch.status = flags.status;
    if (flags.target !== undefined || flags.due !== undefined) patch.target_date = flags.target || flags.due;
    if (flags.start !== undefined) patch.start_date = flags.start;
    if (flags.autonomy !== undefined) patch.autonomy_mode = flags.autonomy;
    if (flags.profile !== undefined) patch.profile = flags.profile;
    if (flags.budget !== undefined) patch.budget_cap_usd = flags.budget;
    const goal = updateGoal(id, patch);
    if (flags.json) {
      console.log(JSON.stringify(goal, null, 2));
      return;
    }
    console.log(`✅ Updated goal ${goal.id} (${goal.status}, ${goal.progress_pct}%)`);
    return;
  }

  if (sub === "delete") {
    const removed = deleteGoal(positional[0] || "");
    if (flags.json) {
      console.log(JSON.stringify({ ok: true, removed }, null, 2));
      return;
    }
    console.log(`🗑 Deleted goal ${removed.id}: ${removed.title}`);
    return;
  }

  if (sub === "discover") {
    const goalId = positional[0] || "";
    const goal = getGoal(goalId);
    if (!goal) {
      console.error(`Goal '${goalId}' not found.`);
      process.exit(1);
    }
    if (flags.questions) {
      const q = buildDiscoveryQuestions(goal);
      if (flags.json) {
        console.log(JSON.stringify({ goal_id: goal.id, ...q }, null, 2));
        return;
      }
      console.log(`Discovery Questions for ${goal.title} (signals: ${q.signals.join(", ") || "none"})`);
      for (const item of q.questions) console.log(`  - [${item.category}] ${item.label}`);
      return;
    }
    const runOut = runGoalDiscovery(goal.id, { useAi: !flags.offline });
    let applied = null;
    if (flags.apply || flags["create-tickets"]) {
      applied = applyDiscoveryToGoal(goal.id, { createTickets: Boolean(flags["create-tickets"]) });
    }
    const result = applied ? { ...runOut, goal: applied.goal, added_milestones: applied.added_milestones, created_tickets: applied.created_tickets } : runOut;
    if (flags.json) {
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    const d = result.discovery;
    console.log(`Discovery Verdict [${d.verdict.toUpperCase()} · ${d.confidence}% · ${d.engine}]`);
    console.log(`  ${d.verdict_rationale}`);
    console.log(`  Suggested milestones: ${(d.suggested_milestones || []).length}`);
    if (applied) {
      console.log(`  Applied ${applied.added_milestones.length} milestones, created ${applied.created_tickets.length} Kanban tickets.`);
    }
    return;
  }

  if (sub === "plan") {
    const plan = buildApprovalPlan(positional[0] || "", { checkAuth: !flags["no-auth-check"] });
    if (flags.json) {
      console.log(JSON.stringify(plan, null, 2));
      return;
    }
    console.log(`Approval Plan for ${plan.title} (${plan.goal_id})`);
    console.log(`  Profile prompt: ${plan.profile_prompt}`);
    console.log(`  Autonomy mode:  ${plan.autonomy_mode} | Budget cap: ${plan.budget_cap_usd !== null ? `$${plan.budget_cap_usd}` : "none"}`);
    console.log(`  Free-tier est.: $${plan.cost_plan.estimated_monthly_usd}/mo (recommended: ${plan.cost_plan.recommended_target})`);
    for (const opt of plan.cost_plan.options) {
      console.log(`    - ${opt.provider} (${opt.role}) — $${opt.monthly_usd}/mo`);
    }
    console.log("  Delegated CLI Auth:");
    for (const a of plan.delegated_auth) {
      console.log(`    - ${a.name}: ${a.status}${a.authenticated ? "" : ` (run: ${a.login_cmd})`}`);
    }
    return;
  }

  if (sub === "approve") {
    const goalId = positional[0] || "";
    const out = approveGoal(goalId, {
      profile_confirmed: Boolean(flags["confirm-profile"]),
      profile: flags.profile || undefined,
      autonomy_mode: flags.autonomy || flags.mode || undefined,
      budget_cap_usd: flags.budget !== undefined ? Number(flags.budget) : undefined,
      free_tier_only: !flags["allow-paid"],
      scaffold_now: Boolean(flags.scaffold),
      target_dir: flags.path || "",
      enclave_name: flags.enclave || "",
      capabilities: {
        scaffold_repo: Boolean(flags.scaffold),
        write_code: true,
        run_qa_security: true,
        git_push_pr: Boolean(flags["allow-push"]),
        provision_free_infra: Boolean(flags["allow-free-infra"]),
        allow_paid_services: Boolean(flags["allow-paid"])
      }
    });
    if (flags.json) {
      console.log(JSON.stringify(out, null, 2));
      return;
    }
    console.log(`✅ Approved goal ${out.goal.id} (profile: ${out.goal.profile}, mode: ${out.goal.autonomy_mode})`);
    if (out.scaffolded) console.log(`  Scaffolded repo at ${out.scaffolded.target_path} (enclave: ${out.scaffolded.enclave})`);
    return;
  }

  if (sub === "run") {
    const goalId = positional[0] || "";
    const out = runGoal(goalId, {
      mode: flags.mode || flags.autonomy || "",
      dryRun: Boolean(flags["dry-run"]),
      harness: flags.harness || "",
      notify: !flags["no-notify"]
    });
    if (flags.json) {
      console.log(JSON.stringify(out, null, 2));
      return;
    }
    console.log(`Goal Run [${out.stopped_reason}] (${out.mode}, ${out.runs.length} step(s), spent $${out.goal.spent_usd.toFixed(2)})`);
    for (const r of out.runs) {
      console.log(`  [${r.status}] ${r.milestone_title} (${r.engine}, $${r.cost_usd.toFixed(4)})`);
    }
    return;
  }

  if (sub === "milestone") {
    const action = args[1] || "";
    const subParsed = parseFlags(args.slice(2));
    const goalId = subParsed.positional[0] || "";
    if (action === "add") {
      const title = subParsed.positional.slice(1).join(" ").trim() || String(subParsed.flags.title || "").trim();
      const out = addGoalMilestone(goalId, {
        title,
        description: subParsed.flags.description || "",
        category: subParsed.flags.category || "product",
        due_date: subParsed.flags.due || subParsed.flags.target || "",
        ticket_id: subParsed.flags.ticket || ""
      });
      if (subParsed.flags.json) {
        console.log(JSON.stringify(out, null, 2));
        return;
      }
      console.log(`✅ Added milestone ${out.milestone.id} to ${goalId}: ${out.milestone.title}`);
      return;
    }
    if (action === "done" || action === "start" || action === "pending") {
      const msId = subParsed.positional[1] || "";
      const nextStatus = action === "start" ? "in_progress" : action;
      const out = updateGoalMilestone(goalId, msId, { status: nextStatus });
      if (subParsed.flags.json) {
        console.log(JSON.stringify(out, null, 2));
        return;
      }
      console.log(`✅ Milestone ${msId} -> ${nextStatus} (goal ${goalId}: ${out.goal.progress_pct}%)`);
      return;
    }
    if (action === "delete") {
      const msId = subParsed.positional[1] || "";
      const out = deleteGoalMilestone(goalId, msId);
      if (subParsed.flags.json) {
        console.log(JSON.stringify(out, null, 2));
        return;
      }
      console.log(`🗑 Deleted milestone ${msId} from ${goalId}`);
      return;
    }
  }

  console.error("Usage: loopcraft goal <list|create|show|update|delete|milestone add|done|start|pending|delete> [options]");
  process.exit(1);
}

function cmdDeploy(args) {
  const sub = args[0] || "plan";
  const { flags } = parseFlags(args.slice(1));
  const repoDir = flags.repo ? canonicalPath(flags.repo) : process.cwd();
  const ws = resolveWorkspace(repoDir);
  const enc = flags.enclave || (ws.enclave !== "unbound" ? ws.enclave : "default");

  if (sub === "plan") {
    const plan = generateDeployPlan({
      enclave: enc,
      repoDir,
      target: flags.target || "auto"
    });
    if (flags.json) {
      console.log(JSON.stringify(plan, null, 2));
      return;
    }
    console.log(`Deployment Plan (${plan.enclave}) -> recommended: ${plan.recommended_target}`);
    console.log(`  Stacks: ${plan.detected_stacks.join(", ") || "none"}`);
    console.log(`  Infra:  ${plan.infra_files.join(", ") || "none"}`);
    console.log(`  Env keys: ${plan.required_env_vars.join(", ") || "none"}`);
    if (plan.missing_files.length) console.log(`  Missing: ${plan.missing_files.join(", ")}`);
    for (const item of plan.checklist) console.log(`  [ ] ${item}`);
    return;
  }
  console.error("Usage: loopcraft deploy plan [--enclave <enc>] [--repo <dir>] [--target <fly|docker|vercel|vps|auto>] [--json]");
  process.exit(1);
}

async function cmdMedia(args) {
  const sub = args[0] || "concepts";
  const { flags, positional } = parseFlags(args.slice(1));
  const repoDir = flags.repo ? canonicalPath(flags.repo) : process.cwd();
  const ws = resolveWorkspace(repoDir);
  const enc = flags.enclave || (ws.enclave !== "unbound" ? ws.enclave : "default");

  if (sub === "concepts") {
    const slug = positional[0] || flags.slug || flags.ticket;
    const prompt = flags.prompt || "";
    if (!slug || !prompt) {
      console.error("Usage: loopcraft media concepts <ticket-or-slug> --prompt \"...\" [--tier draft|final] [--provider fal|replicate] [--count 1] [--enclave <enc>] [--json]");
      process.exit(1);
    }
    try {
      const out = await generateMediaConcepts({
        slug,
        prompt,
        tier: flags.tier || "draft",
        provider: flags.provider || "fal",
        count: flags.count ? Number(flags.count) : 1,
        enclave: enc,
        repoDir,
        ticketId: flags.ticket || ""
      });
      if (flags.json) {
        console.log(JSON.stringify(out, null, 2));
      } else {
        console.log(`Generated ${out.artifacts.length} ${out.tier} concept(s) via ${out.provider} (${out.model}) in ${out.artifacts_dir} (est=$${out.est_cost_usd.toFixed(4)})`);
      }
      return;
    } catch (err) {
      console.error(redactSecrets(err?.message || String(err)));
      process.exit(1);
    }
  }
  console.error("Usage: loopcraft media concepts <ticket-or-slug> --prompt \"...\" [--tier draft|final] [--provider fal|replicate]");
  process.exit(1);
}

async function cmdAgent(args) {
  const sub = args[0] || "list";
  const { flags, positional } = parseFlags(args.slice(1));
  const repoDir = flags.repo ? canonicalPath(flags.repo) : process.cwd();
  const ws = resolveWorkspace(repoDir);
  const enc = flags.enclave || (ws.enclave !== "unbound" ? ws.enclave : "default");

  if (sub === "list") {
    const agents = loadUserAgents();
    if (flags.json) {
      console.log(JSON.stringify({ ok: true, agents }, null, 2));
      return;
    }
    console.log("Department Agent Profiles (~/.loopcraft/user/agents.json):");
    if (!agents.length) {
      console.log("  (no department agent profiles yet — create one with `loopcraft agent create <name>`)");
      return;
    }
    for (const a of agents) {
      console.log(`  - ${a.name} [${a.department}] harness=${a.preferred_harness} signoff=${a.signoff_required ? "yes" : "no"} — ${a.role}`);
    }
    return;
  }
  if (sub === "create") {
    const name = positional[0] || flags.name;
    if (!name) {
      console.error("Usage: loopcraft agent create <name> --department <orchestration|design-house|software-house> --harness <claude|gemini|antigravity|codex> [--role \"...\"] [--signoff]");
      process.exit(1);
    }
    const enabledSkills = flags.skills ? String(flags.skills).split(",").map(s => s.trim()).filter(Boolean) : [];
    const agent = createUserAgent({
      name,
      role: flags.role || name,
      department: flags.department || "software-house",
      preferred_harness: flags.harness || "claude",
      enabled_skills: enabledSkills,
      signoff_required: Boolean(flags.signoff),
      instructions: flags.instructions || ""
    });
    if (flags.json) console.log(JSON.stringify({ ok: true, agent }, null, 2));
    else console.log(`Saved agent profile '${agent.name}' (${agent.department}, ${agent.preferred_harness}).`);
    return;
  }
  if (sub === "run") {
    const name = positional[0] || flags.name;
    const promptText = flags.prompt || positional.slice(1).join(" ");
    if (!name || !promptText) {
      console.error("Usage: loopcraft agent run <name> --prompt \"...\" [--harness <h>] [--enclave <enc>] [--ticket <id>]");
      process.exit(1);
    }
    const agents = loadUserAgents();
    const profile = agents.find(a => a.name === name);
    if (!profile) {
      console.error(`Agent profile not found: ${name}`);
      process.exit(1);
    }
    const harness = flags.harness || profile.preferred_harness || "claude";
    const fullPrompt = `[Department: ${profile.department} | Agent: ${profile.name} (${profile.role})]\n${profile.instructions ? `Instructions: ${profile.instructions}\n` : ""}Task: ${promptText}`;
    const t0 = Date.now();
    const result = await runHeadlessHarness(harness, fullPrompt, {
      cwd: repoDir,
      timeoutMs: Number(flags.timeout || 120000)
    });
    const durationMs = Date.now() - t0;
    recordSpendEntry({
      enclave: enc,
      repoDir,
      department: profile.department,
      harness,
      model: result.usage?.model || flags.model || "",
      input_tokens: result.usage?.input_tokens || 0,
      output_tokens: result.usage?.output_tokens || 0,
      cache_read_tokens: result.usage?.cache_read_tokens || 0,
      duration_ms: result.duration_ms || durationMs,
      cost_usd: flags.cost !== undefined ? Number(flags.cost) : result.usage?.cost_usd,
      ticket_id: flags.ticket || "",
      note: `agent:${profile.name}`
    });
    if (flags.json) {
      console.log(JSON.stringify({ ok: result.ok, agent: profile.name, department: profile.department, harness, duration_ms: durationMs, result }, null, 2));
    } else {
      if (result.stdout) console.log(result.stdout);
      if (!result.ok && result.stderr) console.error(result.stderr);
      console.log(`[${profile.name} -> ${harness}] exit=${result.code} duration=${durationMs}ms`);
    }
    if (!result.ok) process.exit(result.code || 1);
    return;
  }
  console.error("Usage: loopcraft agent <list|create|run>");
  process.exit(1);
}

function cmdSpend(args) {
  const sub = args[0] || "status";
  const { flags } = parseFlags(args.slice(1));
  const repoDir = flags.repo ? canonicalPath(flags.repo) : process.cwd();
  const ws = resolveWorkspace(repoDir);
  const enc = flags.enclave || (ws.enclave !== "unbound" ? ws.enclave : "default");

  if (sub === "status") {
    const out = getSpendStatus({ enclave: enc, repoDir });
    if (flags.json) {
      console.log(JSON.stringify(out, null, 2));
      return;
    }
    const capLabel = out.cap_usd > 0 ? `$${out.cap_usd.toFixed(2)}` : "unlimited";
    console.log(`Spend Ledger (${enc}) — runs=${out.run_count} duration=${Math.round(out.total_duration_ms / 1000)}s cost=$${out.total_cost_usd.toFixed(4)} / cap=${capLabel}${out.over_budget ? " [OVER BUDGET]" : ""}`);
    for (const [dept, cost] of Object.entries(out.by_department)) {
      console.log(`  - ${dept}: cost=$${Number(cost || 0).toFixed(4)}`);
    }
    return;
  }
  if (sub === "log") {
    const { entry } = recordSpendEntry({
      enclave: enc,
      repoDir,
      department: flags.department || "orchestration",
      harness: flags.harness || "cli",
      model: flags.model || "",
      input_tokens: Number(flags["input-tokens"] ?? flags.in ?? 0),
      output_tokens: Number(flags["output-tokens"] ?? flags.out ?? 0),
      cache_read_tokens: Number(flags["cache-read"] ?? 0),
      duration_ms: Number(flags.duration || 0),
      cost_usd: flags.cost !== undefined ? Number(flags.cost) : undefined,
      ticket_id: flags.ticket || "",
      note: flags.note || ""
    });
    if (flags.json) console.log(JSON.stringify({ ok: true, entry }, null, 2));
    else console.log(`Logged spend entry (${entry.department}/${entry.harness}): $${entry.cost_usd.toFixed(4)}, ${entry.duration_ms}ms`);
    return;
  }
  if (sub === "cap") {
    const capUsd = flags.usd !== undefined ? Number(flags.usd) : undefined;
    const deptCaps = {};
    if (flags.dept) {
      const [d, val] = String(flags.dept).split(":");
      if (d && val !== undefined) deptCaps[d.trim()] = Number(val);
    }
    const budget = setEnclaveBudget({ enclave: enc, cap_usd: capUsd, department_caps: deptCaps });
    if (flags.json) console.log(JSON.stringify({ ok: true, budget }, null, 2));
    else console.log(`Updated ${enc} budget cap: $${Number(budget.cap_usd || 0).toFixed(2)}`);
    return;
  }
  console.error("Usage: loopcraft spend <status|log|cap>");
  process.exit(1);
}

async function cmdUpdate(args) {
  const { flags } = parseFlags(args);
  const info = await checkForUpdates({ force: Boolean(flags.force || flags.check) });
  if (flags.check) {
    if (flags.json) return console.log(JSON.stringify(info, null, 2));
    console.log(info.update_available
      ? `⬆️  Update available: v${info.current_version} -> v${info.latest_version} (${info.source})`
      : `✅ LoopCraft OL v${info.current_version} is up to date (${info.source}).`);
    return;
  }
  const res = applyUpdate();
  if (res.ok && res.needs_upgrade) {
    refreshOsRuntime({ forceDefaults: true, upgrade: true });
    const prev = loadInstalledManifest() || {};
    writeInstalledManifest({ active_enclave: prev.active_enclave || "default", skills_installed: prev.skills_installed || [] });
  }
  if (flags.json) return console.log(JSON.stringify(res, null, 2));
  if (!res.ok) {
    console.error(`⚠️  ${res.message}`);
    process.exit(1);
  }
  console.log(`✅ LoopCraft OL updated via ${res.method}.`);
}

function cmdUninstall(args) {
  const purge = args.includes("--purge");
  const agentNames = loadAgentSpecs().map(s => s.name);
  for (const f of getShimFiles()) removeShim(f);
  removeHooksCleanly();
  const claudeCmd = path.join(HOME, ".claude", "commands", "loopcraft.md");
  if (fs.existsSync(claudeCmd)) fs.unlinkSync(claudeCmd);

  for (const targetRoot of SKILL_TARGET_ROOTS) {
    for (const sk of BUNDLED_SKILLS) {
      const dir = path.join(targetRoot, sk);
      if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  for (const [target, dir] of Object.entries(getAgentTargetDirs())) {
    const ext = target === "codex" ? ".toml" : ".md";
    for (const name of agentNames) {
      const f = path.join(dir, `${name}${ext}`);
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
  }
  const manifestPath = getInstalledManifestPath();
  if (fs.existsSync(manifestPath)) fs.unlinkSync(manifestPath);

  if (purge && fs.existsSync(LC_HOME)) {
    fs.rmSync(LC_HOME, { recursive: true, force: true });
    console.log("✅ Completely uninstalled LoopCraft OL and purged ~/.loopcraft/.");
  } else {
    console.log(`✅ Uninstalled LoopCraft OL runtime wiring. User data in ${USER_HOME} preserved (pass --purge to wipe all).`);
  }
}

const [, , command, ...rest] = process.argv;
if (!command) {
  const port = Number(process.env.LOOPCRAFT_PORT || 4318);
  const openBrowser = !process.env.LOOPCRAFT_NO_OPEN;
  if (!isInstalled()) {
    await cmdInit([]);
  } else {
    await startControlPlane({ port, openBrowser, defaultCwd: process.cwd() });
  }
} else {
  switch (command) {
    case "init":
      await cmdInit(rest);
      break;
    case "ui": {
      const { flags } = parseFlags(rest);
      await startControlPlane({
        port: Number(flags.port || process.env.LOOPCRAFT_PORT || 4318),
        openBrowser: !flags["no-open"] && !process.env.LOOPCRAFT_NO_OPEN,
        defaultCwd: process.cwd(),
        mode: flags.installer ? "installer" : ""
      });
      break;
    }
    case "board":
      await cmdBoard(rest);
      break;
    case "ticket":
      cmdTicket(rest);
      break;
    case "worktree":
      cmdWorktree(rest);
      break;
    case "brain":
      cmdBrain(rest);
      break;
    case "update":
      await cmdUpdate(rest);
      break;
    case "persona":
      cmdPersona(rest);
      break;
    case "skills":
      cmdSkills(rest);
      break;
    case "hud":
      cmdHud();
      break;
    case "agents":
      cmdAgents(rest);
      break;
    case "context":
      cmdContext(rest);
      break;
    case "route":
      cmdRoute(rest);
      break;
    case "task":
      cmdTask(rest);
      break;
    case "pivot":
      cmdPivot(rest);
      break;
    case "enclave":
      cmdEnclave(rest);
      break;
    case "preflight":
      await cmdPreflight(rest);
      break;
    case "session":
      cmdSession(rest);
      break;
    case "intake":
      cmdIntake(rest);
      break;
    case "sessions":
      cmdSessions(rest);
      break;
    case "telemetry":
      cmdTelemetry(rest);
      break;
    case "handoff":
      cmdHandoff(rest);
      break;
    case "skill":
      cmdSkill(rest);
      break;
    case "agent":
      await cmdAgent(rest);
      break;
    case "spend":
      cmdSpend(rest);
      break;
    case "media":
      await cmdMedia(rest);
      break;
    case "goal":
    case "goals":
      cmdGoal(rest);
      break;
    case "deploy":
      cmdDeploy(rest);
      break;
    case "mcp":
      await cmdMcp(rest);
      break;
    case "doctor":
      cmdDoctor();
      break;
    case "uninstall":
      cmdUninstall(rest);
      break;
    default:
      console.log(`LoopCraft Orchestration Layer (LoopCraft OL) v${getOsVersion()} — CLI
Usage:
  loopcraft                      Smart entry: launches 6-screen installer on first run, Control Plane afterward
  loopcraft init [--yes|--cli|--upgrade]  Interactive onboarding / non-destructive upgrade (preserves ~/.loopcraft/user/)
  loopcraft ui [--port 4318]     Launch Local Engineering Control Plane (http://127.0.0.1:4318)
  loopcraft board <open|columns|add-col|rename-col|remove-col>
  loopcraft ticket <create|list|move|edit|delete>
  loopcraft goal <list|create|show|update|delete|milestone> Manage outcome Goals, timelines, budgets & milestones
  loopcraft intake "<prompt>"    Smart Intake: parse natural language and auto-route a ticket
  loopcraft sessions [--promote <id>] List local session feed or promote an untracked session to a ticket
  loopcraft telemetry <summary|log> View or record token, spend & savings telemetry across harnesses
  loopcraft handoff <create|show|resume> Generate, view, or delegate a secret-free Session CV handoff packet
  loopcraft mcp [config]         Start zero-dependency stdio MCP server or print client MCP snippets
  loopcraft worktree <ticket-id> Create isolated git worktree, copy .env, bind ticket & start active
  loopcraft brain <distill|remember|search> Distill, append tagged facts, or search enclave brain memory
  loopcraft skill <list|add|toggle> Manage central user skills & per-harness toggles
  loopcraft agent <list|create|run> Manage department agent profiles & run headless tasks
  loopcraft spend <status|log|cap> View or log local spend & duration ledger with budget caps
  loopcraft media concepts <slug> Generate Design House concept stills (fal/replicate, env-only auth)
  loopcraft deploy plan [--target auto] Advisory release-time deployment plan from repo signatures
  loopcraft update [--check]     Check GitHub/npm for updates & apply safely
  loopcraft persona <show|add|use>
  loopcraft skills <list|install>
  loopcraft hud                  Live single-line terminal status bar
  loopcraft agents <build|list>  Compile subagents across Claude, Gemini CLI, Antigravity & Codex
  loopcraft context [--json]     <350-token boot brief
  loopcraft route --intent "..." Match specialist skills
  loopcraft task <init|add|...>  Append-only JSON task ledger
  loopcraft pivot --gate --error SHA-256 failure-loop breaker (exit 42 = pivot)
  loopcraft enclave <add|list>   Bind workspace enclaves
  loopcraft preflight <enclave>  Corporate VPN / DB reachability gate (exit 3 = freeze)
  loopcraft doctor               Verify scanners, token stack & wiring
  loopcraft uninstall [--purge]  Cleanly remove runtime wiring (preserves ~/.loopcraft/user unless --purge)`);
  }
}
