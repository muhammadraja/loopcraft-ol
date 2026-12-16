import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createControlPlaneServer } from "../runtime/server.mjs";
import { applyUpdate, computeSkillRecommendations, detectInitiatingHarness, normalizeHarness, probeEnvironment } from "../runtime/store.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(__dirname, "..", "runtime", "cli.mjs");

function runCli(args, env, cwd) {
  return spawnSync(process.execPath, [CLI, ...args], { env, cwd, encoding: "utf8" });
}

function makeAuthedFetch(srv) {
  return (url, opts = {}) => fetch(url, {
    ...opts,
    headers: { "X-LoopCraft-Token": srv.apiToken, ...(opts.headers || {}) }
  });
}

test("LoopCraft OL v6.1.0 end-to-end: persona onboarding, worktree topology, Jira Kanban + custom columns, Web UI API, subagents & uninstall", async () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "lc-v6-home-"));
  const workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), "lc-v6-ws-"));
  const env = { ...process.env, HOME: fakeHome };

  // Create multi-repo workspace: 1 real repo (with manage.py -> Django/Postgres signal) + 1 linked worktree
  const repoA = path.join(workspaceDir, "platform");
  fs.mkdirSync(path.join(repoA, ".git"), { recursive: true });
  fs.writeFileSync(path.join(repoA, "manage.py"), "#!/usr/bin/env python3\n", "utf8");

  const wtB = path.join(workspaceDir, "wt-feature-1");
  fs.mkdirSync(wtB, { recursive: true });
  fs.writeFileSync(path.join(wtB, ".git"), "gitdir: ../platform/.git/worktrees/wt-feature-1\n", "utf8");

  // 1. Non-interactive init with persona & enclave binding (defaults to governed L1)
  const rInit = runCli([
    "init", "--yes", "--no-ui", "--no-skill-install",
    "--role", "fullstack",
    "--mode", "dayjob",
    "--note", "Django + React multi-repo",
    "--path", workspaceDir,
    "--enclave", "acme-app",
    "--scope", "fin-ops,api"
  ], env, workspaceDir);
  assert.equal(rInit.status, 0, rInit.stderr);
  assert.ok(!fs.existsSync(path.join(fakeHome, ".claude", "settings.json")));

  // 2. Verify context separates full repos from worktrees & loads persona
  const rCtx = runCli(["context", "--json"], env, workspaceDir);
  assert.equal(rCtx.status, 0, rCtx.stderr);
  const ctx = JSON.parse(rCtx.stdout);
  assert.equal(ctx.enclave, "acme-app");
  assert.match(ctx.profile, /^governed \(L1/);
  assert.deepEqual(ctx.topology.repos, ["platform"]);
  assert.deepEqual(ctx.topology.worktrees, ["wt-feature-1"]);
  assert.match(ctx.persona, /Full-Stack Developer/);

  // 3. Verify --force-defaults NEVER wipes user state in ~/.loopcraft/user/
  const rForce = runCli(["init", "--yes", "--no-ui", "--no-skill-install", "--force-defaults"], env, workspaceDir);
  assert.equal(rForce.status, 0, rForce.stderr);
  const ctxAfterForce = JSON.parse(runCli(["context", "--json"], env, workspaceDir).stdout);
  assert.equal(ctxAfterForce.enclave, "acme-app");

  // 4. Verify Jira-familiar 5-column Kanban + custom column + ticket lifecycle
  const cols = JSON.parse(runCli(["board", "columns", "--json"], env, workspaceDir).stdout);
  assert.deepEqual(cols.map(c => c.title), ["Backlog", "Ready for Development", "In Progress", "In Review", "Complete"]);

  const rAddCol = runCli(["board", "add-col", "Blocked / VPN", "--stage", "active"], env, workspaceDir);
  assert.equal(rAddCol.status, 0, rAddCol.stderr);

  const tk = JSON.parse(runCli(["ticket", "create", "Implement usage alerts", "--priority", "P1", "--external-ref", "PROJ-99", "--json"], env, workspaceDir).stdout);
  assert.equal(tk.id, "ACM-101");
  assert.equal(tk.column_title, "Backlog");

  const moved = JSON.parse(runCli(["ticket", "move", "ACM-101", "In Progress", "--json"], env, workspaceDir).stdout);
  assert.equal(moved.stage, "active");

  // 5. Verify Local Web Control Plane HTTP API (isolated against fakeHome)
  const prevHome = process.env.HOME;
  process.env.HOME = fakeHome;
  let browseResult = { ok: true, path: workspaceDir };
  const otherDir = fs.mkdtempSync(path.join(os.tmpdir(), "lc-v6-other-"));
  const srv = createControlPlaneServer({
    defaultCwd: otherDir,
    browseFolder: async () => browseResult
  });
  await new Promise(resolve => srv.listen(0, "127.0.0.1", resolve));
  const port = srv.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const apiFetch = makeAuthedFetch(srv);

  try {
    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const htmlText = await htmlRes.text();
    assert.match(htmlText, /Loop<\/span><span class="craft">Craft/);
    assert.match(htmlText, /data-theme-btn="system"/);
    assert.match(htmlText, /Browse Folder…/);
    assert.match(htmlText, /overflow-wrap:\s*anywhere/);
    assert.match(htmlText, /class="monolith"/);
    assert.match(htmlText, /class="folder-top"/);
    assert.match(htmlText, /class="brand-tab"/);
    assert.match(htmlText, /class="folder-nav"/);
    assert.match(htmlText, /src="\/logo\.svg"/);
    assert.match(htmlText, /modal-close/);
    assert.match(htmlText, /THEME_ICONS/);
    assert.match(htmlText, /backdrop-filter:\s*blur\(28px\)\s*saturate\(185%\)/);
    assert.match(htmlText, /<div class="brand-sub">ORCHESTRATION LAYER<\/div>/);
    assert.match(htmlText, /#BEF264/i);
    assert.match(htmlText, /#38BDF8/i);
    assert.match(htmlText, /SF Pro Display/);
    assert.match(htmlText, /system-ui/);
    assert.doesNotMatch(htmlText, /fonts\.googleapis\.com/);
    assert.match(htmlText, /https:\/\/github\.com\/muhammadraja/);
    assert.doesNotMatch(htmlText, /<header class="topbar/);

    // Bug #2: Verify L0 -> L1 (selected) -> L2 -> L3 card order
    const idxL0 = htmlText.indexOf('data-prof="observer"');
    const idxL1 = htmlText.indexOf('data-prof="governed"');
    const idxL2 = htmlText.indexOf('data-prof="patrol"');
    const idxL3 = htmlText.indexOf('data-prof="autonomous"');
    assert.ok(idxL0 > 0 && idxL0 < idxL1 && idxL1 < idxL2 && idxL2 < idxL3, "Governance cards must be ordered L0 -> L1 -> L2 -> L3");
    assert.match(htmlText, /class="choice-card selected" data-prof="governed"/);

    const logoRes = await fetch(`${baseUrl}/logo.svg`);
    assert.equal(logoRes.status, 200);
    const logoSvg = await logoRes.text();
    assert.match(logoSvg, /<svg/);
    assert.match(logoSvg, /#BEF264/i);
    assert.match(logoSvg, /#86EFAC/i);
    assert.match(logoSvg, /#38BDF8/i);
    assert.match(logoSvg, /#60A5FA/i);

    const wmRes = await fetch(`${baseUrl}/logo-wordmark.svg`);
    assert.equal(wmRes.status, 200);
    assert.match(wmRes.headers.get("content-type") || "", /image\/svg\+xml/);
    const wmSvg = await wmRes.text();
    assert.match(wmSvg, /viewBox="0 0 280 64"/);
    assert.match(wmSvg, /Space Grotesk/);
    assert.match(wmSvg, /#F4F7FC/i);
    assert.match(wmSvg, /#BEF264/i);
    assert.match(wmSvg, /#38BDF8/i);

    // Bug #3: Verify POST /api/browse-folder (success & cancel)
    const browseOk = await apiFetch(`${baseUrl}/api/browse-folder`, { method: "POST", body: "{}" });
    assert.equal(browseOk.status, 200);
    assert.deepEqual(await browseOk.json(), { ok: true, path: workspaceDir });

    browseResult = { ok: false, canceled: true, path: "" };
    const browseCancel = await apiFetch(`${baseUrl}/api/browse-folder`, { method: "POST", body: "{}" });
    assert.equal(browseCancel.status, 200);
    assert.equal((await browseCancel.json()).canceled, true);

    const scanRes = await apiFetch(`${baseUrl}/api/scan`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetPath: workspaceDir })
    });
    assert.equal(scanRes.status, 200);
    const scanJson = await scanRes.json();
    assert.ok(scanJson.signals.includes("django"));

    const stateRes = await apiFetch(`${baseUrl}/api/state?enclave=acme-app`);
    assert.equal(stateRes.status, 200);
    const stateJson = await stateRes.json();
    assert.equal(stateJson.tickets.length, 1);
    assert.ok(stateJson.stack_signals.includes("django"));
    assert.ok(stateJson.stack_signals.includes("postgres"));
    assert.equal(stateJson.workspace.profile, "governed");
    assert.equal(stateJson.workspace.level, "L1");

    // Bug #1: Saving L3 on enclave updates GET /api/state workspace even when defaultCwd differs
    const encUpdateRes = await apiFetch(`${baseUrl}/api/enclaves`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "acme-app", targetPath: workspaceDir, profile: "autonomous", scopes: ["fin-ops"] })
    });
    assert.equal(encUpdateRes.status, 200);
    const stateAfterL3 = await (await apiFetch(`${baseUrl}/api/state?enclave=acme-app`)).json();
    assert.equal(stateAfterL3.workspace.profile, "autonomous");
    assert.equal(stateAfterL3.workspace.level, "L3");

    // Bug #4: Persona create, edit in-place, duplicate prevention, switch & delete
    const pCreate = await (await apiFetch(`${baseUrl}/api/persona`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "QA Systems Lead", archetype: "lead", work_mode: "dayjob", default_profile: "governed", note: "Strict review" })
    })).json();
    assert.equal(pCreate.ok, true);
    const roleCountAfterCreate = pCreate.persona.roles.length;

    const pEdit = await (await apiFetch(`${baseUrl}/api/persona`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: pCreate.role.id, title: "QA Principal Lead", archetype: "lead", work_mode: "dayjob", default_profile: "patrol", note: "Updated note" })
    })).json();
    assert.equal(pEdit.persona.roles.length, roleCountAfterCreate);
    assert.equal(pEdit.role.title, "QA Principal Lead");

    // Saving identical title/archetype/mode without id updates in place instead of duplicating
    const pNoDup = await (await apiFetch(`${baseUrl}/api/persona`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "QA Principal Lead", archetype: "lead", work_mode: "dayjob", default_profile: "governed", note: "No dup" })
    })).json();
    assert.equal(pNoDup.persona.roles.length, roleCountAfterCreate);

    // Reject deleting active role
    const delActiveRes = await apiFetch(`${baseUrl}/api/persona?id=${encodeURIComponent(pCreate.role.id)}`, { method: "DELETE" });
    assert.equal(delActiveRes.status, 400);

    // Switch back to original role, then delete temporary role
    const firstRoleId = pNoDup.persona.roles.find(r => r.id !== pCreate.role.id).id;
    const swRes = await apiFetch(`${baseUrl}/api/persona`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active_role_id: firstRoleId })
    });
    assert.equal(swRes.status, 200);
    const delRes = await apiFetch(`${baseUrl}/api/persona?id=${encodeURIComponent(pCreate.role.id)}`, { method: "DELETE" });
    assert.equal(delRes.status, 200);
    assert.equal((await delRes.json()).persona.roles.length, roleCountAfterCreate - 1);

    // Bug #5: Legacy skills.json without tier field never returns undefined tiers
    fs.writeFileSync(path.join(fakeHome, ".loopcraft", "skills.json"), JSON.stringify({
      version: "6.0",
      skills: [
        { id: "ponytail", local_names: ["ponytail"], note: "Legacy entry without tier", install: "node -e process.exit(0)" },
        { id: "custom-legacy", local_names: ["custom-legacy"], note: "Custom skill without tier" }
      ]
    }, null, 2));
    const legacySkillsState = await (await apiFetch(`${baseUrl}/api/state?enclave=acme-app`)).json();
    assert.ok(legacySkillsState.skills.every(s => typeof s.tier === "string" && s.tier !== "undefined"));
    const legacyPonytail = legacySkillsState.skills.find(s => s.id === "ponytail");
    assert.equal(legacyPonytail.tier, "preset");

    // Bug #5: Install fails cleanly (ok: false) if skill directory is still missing after install command
    const failInstallRes = await (await apiFetch(`${baseUrl}/api/skills/install`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "ponytail" })
    })).json();
    assert.equal(failInstallRes.ok, false);
    assert.match(failInstallRes.error, /not found after install/i);
    assert.ok(fs.existsSync(path.join(fakeHome, ".gemini", "config", "agents", "loopcraft-reviewer.md")));
  } finally {
    srv.close();
    process.env.HOME = prevHome;
    fs.rmSync(otherDir, { recursive: true, force: true });
  }

  // 6. Verify clean uninstall preserves user state unless --purge
  assert.equal(runCli(["uninstall"], env, workspaceDir).status, 0);
  assert.ok(fs.existsSync(path.join(fakeHome, ".loopcraft", "user", "workspaces.json")));
  assert.equal(runCli(["uninstall", "--purge"], env, workspaceDir).status, 0);
  assert.ok(!fs.existsSync(path.join(fakeHome, ".loopcraft")));

  fs.rmSync(fakeHome, { recursive: true, force: true });
  fs.rmSync(workspaceDir, { recursive: true, force: true });
});

async function spawnCliAndWaitReady(args, env, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { env, cwd, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      try { child.kill("SIGKILL"); } catch {}
      reject(new Error(`Timed out waiting for CLI ready. stdout=${out} stderr=${err}`));
    }, 8000);
    child.stdout.on("data", chunk => {
      out += chunk.toString("utf8");
      const m = out.match(/http:\/\/127\.0\.0\.1:\d+[^\s]*/);
      if (m) {
        clearTimeout(timer);
        resolve({ child, url: m[0], stdout: out });
      }
    });
    child.stderr.on("data", chunk => { err += chunk.toString("utf8"); });
    child.on("exit", code => {
      if (!out.includes("http://127.0.0.1:")) {
        clearTimeout(timer);
        reject(new Error(`CLI exited early (${code}). stdout=${out} stderr=${err}`));
      }
    });
  });
}

test("6-screen installer templates, SSE install/events, zero-arg routing, upgrade & dirty-git updater", async () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "lc-inst-home-"));
  const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), "lc-inst-ws-"));
  const prevHome = process.env.HOME;
  process.env.HOME = fakeHome;

  // 1. Fresh home has no .installed.json -> zero-arg opens installer
  const envZero = { ...process.env, HOME: fakeHome, DISPLAY: process.env.DISPLAY || ":0", LOOPCRAFT_PORT: "0", LOOPCRAFT_NO_OPEN: "1" };
  const firstRun = await spawnCliAndWaitReady([], envZero, wsDir);
  try {
    assert.match(firstRun.url, /\?mode=installer$/);
    const instHtml = await (await fetch(firstRun.url)).text();
    assert.doesNotMatch(instHtml, /class="folder-nav"/);
    assert.match(instHtml, /id="inst-step-1"/);
    assert.match(instHtml, /id="inst-step-6"/);
    assert.match(instHtml, /https:\/\/github\.com\/muhammadraja/);
  } finally {
    firstRun.child.kill("SIGTERM");
    await new Promise(r => firstRun.child.once("exit", r));
  }

  // 2. Direct server API: probe, skills preview, SSE install, SSE state-changed events
  const srv = createControlPlaneServer({ defaultCwd: wsDir });
  await new Promise(resolve => srv.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${srv.address().port}`;
  const apiFetch = makeAuthedFetch(srv);
  try {
    // Uninstalled -> GET / renders installer
    const rUninst = await (await fetch(`${baseUrl}/`)).text();
    assert.doesNotMatch(rUninst, /class="folder-nav"/);
    const rAppForce = await (await fetch(`${baseUrl}/?mode=app`)).text();
    assert.match(rAppForce, /class="folder-nav"/);

    const probe = await (await apiFetch(`${baseUrl}/api/probe`)).json();
    assert.ok(Array.isArray(probe.system) && probe.system.some(x => x.id === "node"));
    assert.ok(Array.isArray(probe.runtimes));

    const prevSkills = await (await apiFetch(`${baseUrl}/api/skills/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archetype: "fullstack", signals: ["django"] })
    })).json();
    assert.ok(prevSkills.skills.length > 0);

    // Run SSE installer endpoint (skipSkillInstall for offline test determinism)
    const sseInstallRes = await apiFetch(`${baseUrl}/api/install/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetPath: wsDir,
        enclave: "demo",
        archetype: "fullstack",
        work_mode: "solo",
        profile: "autonomous",
        skipSkillInstall: true
      })
    });
    assert.equal(sseInstallRes.status, 200);
    const sseText = await sseInstallRes.text();
    assert.match(sseText, /event: step/);
    assert.match(sseText, /event: complete/);
    assert.ok(fs.existsSync(path.join(fakeHome, ".loopcraft", ".installed.json")));

    // Installed -> GET / renders Control Plane
    const rInstalled = await (await fetch(`${baseUrl}/`)).text();
    assert.match(rInstalled, /class="folder-nav"/);

    // SSE /api/events receives state-changed upon ticket creation
    const evRes = await apiFetch(`${baseUrl}/api/events`);
    assert.equal(evRes.status, 200);
    const reader = evRes.body.getReader();
    const dec = new TextDecoder();
    const firstChunk = dec.decode((await reader.read()).value);
    assert.match(firstChunk, /event: ready/);

    const tkCreate = await apiFetch(`${baseUrl}/api/tickets`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enclave: "demo", title: "Verify SSE event" })
    });
    assert.equal(tkCreate.status, 201);

    let receivedChange = "";
    for (let i = 0; i < 4; i++) {
      const next = await reader.read();
      receivedChange += dec.decode(next.value || new Uint8Array());
      if (receivedChange.includes("event: state-changed")) break;
    }
    await reader.cancel();
    assert.match(receivedChange, /event: state-changed/);
  } finally {
    srv.close();
  }

  // 3. After installation, zero-arg entry launches Control Plane (no ?mode=installer)
  const secondRun = await spawnCliAndWaitReady([], envZero, wsDir);
  try {
    assert.doesNotMatch(secondRun.url, /mode=installer/);
  } finally {
    secondRun.child.kill("SIGTERM");
    await new Promise(r => secondRun.child.once("exit", r));
  }

  // 4. init --upgrade preserves user state
  const rUpg = runCli(["init", "--upgrade"], { ...process.env, HOME: fakeHome }, wsDir);
  assert.equal(rUpg.status, 0, rUpg.stderr);
  const ticketsAfterUpg = JSON.parse(runCli(["ticket", "list", "--enclave", "demo", "--json"], { ...process.env, HOME: fakeHome }, wsDir).stdout);
  assert.equal(ticketsAfterUpg.length, 1);

  // 5. Dirty git clone guard on applyUpdate
  const manifestFile = path.join(fakeHome, ".loopcraft", ".installed.json");
  const curMan = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  curMan.install_method = "git-clone";
  fs.writeFileSync(manifestFile, JSON.stringify(curMan, null, 2));
  const dirtyRes = applyUpdate({
    runCmd: (cmd, args) => {
      if (cmd === "git" && args[0] === "status") return { status: 0, stdout: " M runtime/server.mjs\n", stderr: "" };
      return { status: 0, stdout: "", stderr: "" };
    }
  });
  assert.equal(dirtyRes.ok, false);
  assert.equal(dirtyRes.dirty, true);

  process.env.HOME = prevHome;
  fs.rmSync(fakeHome, { recursive: true, force: true });
  fs.rmSync(wsDir, { recursive: true, force: true });
});

test("loopcraft worktree & brain distill (+ auto-distill on move to done)", () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "lc-wt-home-"));
  const parentDir = fs.mkdtempSync(path.join(os.tmpdir(), "lc-wt-parent-"));
  const repoDir = path.join(parentDir, "app");
  fs.mkdirSync(repoDir, { recursive: true });
  const env = { ...process.env, HOME: fakeHome };

  try {
    spawnSync("git", ["init"], { cwd: repoDir, encoding: "utf8" });
    spawnSync("git", ["config", "user.email", "qa@loopcraft.local"], { cwd: repoDir, encoding: "utf8" });
    spawnSync("git", ["config", "user.name", "LoopCraft QA"], { cwd: repoDir, encoding: "utf8" });
    fs.writeFileSync(path.join(repoDir, "README.md"), "# app\n", "utf8");
    fs.writeFileSync(path.join(repoDir, ".env.example"), "PORT=4318\n", "utf8");
    spawnSync("git", ["add", "."], { cwd: repoDir, encoding: "utf8" });
    spawnSync("git", ["commit", "-m", "initial commit"], { cwd: repoDir, encoding: "utf8" });

    assert.equal(runCli(["init", "--yes", "--no-ui", "--no-skill-install", "--path", repoDir, "--enclave", "app"], env, repoDir).status, 0);
    const tk = JSON.parse(runCli(["ticket", "create", "Fix auth flow", "--json"], env, repoDir).stdout);

    const wtOut = JSON.parse(runCli(["worktree", tk.id, "--enclave", "app", "--json"], env, repoDir).stdout);
    assert.equal(wtOut.ok, true);
    assert.equal(wtOut.env_copied, true);
    assert.equal(wtOut.ticket.stage, "active");
    assert.equal(wtOut.ticket.worktree, `wt-${tk.id.toLowerCase()}`);
    assert.ok(fs.existsSync(path.join(wtOut.worktree_path, ".env")));

    // Brain distill from .loop/attempts.json + .loop/artifacts/review.md + auto-distill on Complete
    fs.mkdirSync(path.join(repoDir, ".loop", "artifacts"), { recursive: true });
    fs.writeFileSync(path.join(repoDir, ".loop", "attempts.json"), JSON.stringify({
      attempts: [{ sig: "deadbeef", gate: "pytest", error: "AssertionError: token expired" }]
    }));
    fs.writeFileSync(path.join(repoDir, ".loop", "artifacts", "review.md"), "- [BLOCKING] Always validate JWT expiry\n");

    const moveDone = JSON.parse(runCli(["ticket", "move", tk.id, "Complete", "--json"], env, repoDir).stdout);
    assert.equal(moveDone.stage, "done");

    const brainDistill = JSON.parse(runCli(["brain", "distill", "--enclave", "app", "--json"], env, repoDir).stdout);
    assert.equal(brainDistill.added_count, 0, "Auto-distill on move to Complete should have already recorded both lessons");
    const decisions = fs.readFileSync(path.join(fakeHome, ".loopcraft", "user", "enclaves", "app", "decisions.md"), "utf8");
    assert.match(decisions, /deadbeef/);
    assert.match(decisions, /Always validate JWT expiry/);
  } finally {
    fs.rmSync(fakeHome, { recursive: true, force: true });
    fs.rmSync(parentDir, { recursive: true, force: true });
  }
});

test("Built-in CEO role, custom onboarding role persistence, and POST /api/roles/generate AI role builder", async () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "lc-ceo-home-"));
  const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), "lc-ceo-ws-"));
  const prevHome = process.env.HOME;
  process.env.HOME = fakeHome;

  const srv = createControlPlaneServer({ defaultCwd: wsDir });
  await new Promise(resolve => srv.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${srv.address().port}`;
  const apiFetch = makeAuthedFetch(srv);

  try {
    // 1. Built-in CEO archetype exists and recommends CEO preset skills
    const initState = await (await apiFetch(`${baseUrl}/api/state`)).json();
    const ceoArch = (initState.archetypes || []).find(a => a.id === "ceo");
    assert.ok(ceoArch, "Built-in 'ceo' archetype must exist in defaults/personas.json");
    assert.match(ceoArch.label, /CEO/);

    const ceoSkills = await (await apiFetch(`${baseUrl}/api/skills/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archetype: "ceo", signals: [] })
    })).json();
    const recIds = (ceoSkills.skills || []).filter(s => s.recommended).map(s => s.id);
    assert.ok(recIds.includes("graphify") && recIds.includes("humanizer"), "CEO preset skills must be recommended");

    // 2. Onboarding with custom role title (e.g. 'CEO' while fullstack card or custom role selected) never overwrites default-fullstack
    const instRes = await apiFetch(`${baseUrl}/api/install/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetPath: wsDir,
        enclave: "exec-ws",
        archetype: "fullstack",
        work_mode: "solo",
        role_title: "CEO",
        role_note: "Company strategy and multi-app delivery",
        profile: "autonomous",
        skipSkillInstall: true
      })
    });
    assert.equal(instRes.status, 200);
    await instRes.text();

    const stAfterCustom = await (await apiFetch(`${baseUrl}/api/state?enclave=exec-ws`)).json();
    assert.equal(stAfterCustom.persona.active.title, "CEO");
    assert.equal(stAfterCustom.persona.active_role_id, "ceo");
    assert.notEqual(stAfterCustom.persona.active_role_id, "default-fullstack");
    assert.equal(stAfterCustom.workspace.role_id, "ceo");

    // 3. POST /api/roles/generate validates empty prompts and synthesizes structured roles offline
    const badGen = await apiFetch(`${baseUrl}/api/roles/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "   " })
    });
    assert.equal(badGen.status, 400);

    const genCeo = await (await apiFetch(`${baseUrl}/api/roles/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "CEO managing product strategy, engineering priorities, and release readiness" })
    })).json();
    assert.equal(genCeo.ok, true);
    assert.equal(genCeo.role.title, "CEO");
    assert.equal(genCeo.role.archetype, "ceo");
    assert.ok(Array.isArray(genCeo.role.focus_areas) && genCeo.role.focus_areas.length >= 3);
    assert.ok(genCeo.role.governance_hint.length > 10);
    assert.ok(genCeo.role.subagent_framing.length > 10);

    const genArch = await (await apiFetch(`${baseUrl}/api/roles/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Staff Django & Security Architect overseeing APIs, Postgres migrations, and OWASP reviews" })
    })).json();
    assert.equal(genArch.ok, true);
    assert.match(genArch.role.title, /Staff Django & Security Architect/i);
    assert.equal(genArch.role.archetype, "lead");
    assert.ok(genArch.role.preferred_skills.includes("supabase-postgres-best-practices"));

    // Save generated role via POST /api/persona and confirm activation & structured fields persist
    const savedGen = await (await apiFetch(`${baseUrl}/api/persona`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(genArch.role)
    })).json();
    assert.equal(savedGen.ok, true);
    assert.equal(savedGen.persona.active.title, genArch.role.title);
    assert.deepEqual(savedGen.persona.active.focus_areas, genArch.role.focus_areas);
  } finally {
    srv.close();
    process.env.HOME = prevHome;
    fs.rmSync(fakeHome, { recursive: true, force: true });
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});

test("Mission Control Dashboard default home, top nav Board access, telemetry, Smart Intake, Session CV promote, stalled nudges & completion history", async () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "lc-dash-home-"));
  const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), "lc-dash-ws-"));
  const staleRepo = path.join(wsDir, "legacy-checkout");
  const apiRepo = path.join(wsDir, "api-service");
  fs.mkdirSync(staleRepo, { recursive: true });
  fs.mkdirSync(apiRepo, { recursive: true });

  // Initialize git repo with backdated first & last commit (>30 days old, idle >14 days)
  const oldEnv = {
    ...process.env,
    GIT_AUTHOR_DATE: "2025-01-10T12:00:00Z",
    GIT_COMMITTER_DATE: "2025-01-10T12:00:00Z",
    GIT_AUTHOR_NAME: "LoopCraft Test",
    GIT_AUTHOR_EMAIL: "test@loopcraft.local",
    GIT_COMMITTER_NAME: "LoopCraft Test",
    GIT_COMMITTER_EMAIL: "test@loopcraft.local"
  };
  spawnSync("git", ["init", "-q"], { cwd: staleRepo });
  fs.writeFileSync(path.join(staleRepo, "README.md"), "# Legacy Checkout\n", "utf8");
  spawnSync("git", ["add", "README.md"], { cwd: staleRepo });
  spawnSync("git", ["commit", "-q", "-m", "chore: initial commit"], { cwd: staleRepo, env: oldEnv });

  spawnSync("git", ["init", "-q"], { cwd: apiRepo });
  fs.writeFileSync(path.join(apiRepo, "server.mjs"), "console.log('ok');\n", "utf8");
  spawnSync("git", ["add", "server.mjs"], { cwd: apiRepo });
  spawnSync("git", ["commit", "-q", "-m", "feat: api scaffold"], { cwd: apiRepo });

  const prevHome = process.env.HOME;
  process.env.HOME = fakeHome;
  const srv = createControlPlaneServer({ defaultCwd: wsDir });
  await new Promise(resolve => srv.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${srv.address().port}`;
  const apiFetch = makeAuthedFetch(srv);

  try {
    // Install/bind multi-repo workspace so GET / renders app mode (not installer)
    const instRes = await apiFetch(`${baseUrl}/api/install/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetPath: wsDir,
        enclave: "commerce",
        archetype: "fullstack",
        work_mode: "solo",
        profile: "autonomous",
        skipSkillInstall: true
      })
    });
    assert.equal(instRes.status, 200);
    await instRes.text();

    // 1. Default landing HTML serves Overview Dashboard active & sidebar Board nav (no duplicate topnav or topbar)
    const homeHtml = await (await fetch(`${baseUrl}/`)).text();
    assert.match(homeHtml, /id="view-dashboard" class="view active"/);
    assert.doesNotMatch(homeHtml, /id="view-board" class="view active"/);
    assert.doesNotMatch(homeHtml, /class="mc-topnav/);
    assert.doesNotMatch(homeHtml, /<header class="topbar/);
    assert.match(homeHtml, /class="nav-item active"[^>]*data-view="dashboard"/);
    assert.match(homeHtml, /data-view="board"[\s\S]*?<span class="nav-label">Board<\/span>/);
    assert.ok(homeHtml.includes("$${Number(ts.estimated_spend_usd"), "renderPage must preserve $$ currency literals");
    for (const cardId of ["mc-card-tokens", "mc-card-flow", "mc-card-sessions", "mc-card-stalled", "mc-card-intake"]) {
      assert.ok(homeHtml.includes(cardId), `Dashboard HTML must contain #${cardId}`);
    }

    // 2. Smart Intake (POST /api/intake) parses NL prompt -> priority, type, repo, harness & creates ticket
    const intakeRes = await apiFetch(`${baseUrl}/api/intake`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: "Urgent fix Stripe webhook timeout in api-service using claude",
        enclave: "commerce"
      })
    });
    assert.equal(intakeRes.status, 201);
    const intakeJson = await intakeRes.json();
    assert.equal(intakeJson.ok, true);
    assert.equal(intakeJson.ticket.priority, "P1");
    assert.equal(intakeJson.ticket.type, "bug");
    assert.equal(intakeJson.ticket.harness, "claude");
    assert.ok(intakeJson.ticket.repos.includes("api-service"));
    assert.equal(intakeJson.ticket.stage, "ready");

    // Create a Backlog ticket and mark the P1 ticket Done to test completion rate & history.jsonl
    const tkBacklog = await (await apiFetch(`${baseUrl}/api/tickets`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enclave: "commerce", title: "Add metrics export", column: "backlog" })
    })).json();
    assert.equal(tkBacklog.ok, true);

    const patchDone = await apiFetch(`${baseUrl}/api/tickets/${encodeURIComponent(intakeJson.ticket.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enclave: "commerce", column: "complete", skipDistill: true })
    });
    assert.equal(patchDone.status, 200);

    // 3. Telemetry across harnesses (antigravity, claude, gemini, codex) & Session CV 1-click Promote
    for (const [harness, tIn, tOut, tSav] of [
      ["antigravity", 12000, 3000, 4000],
      ["claude", 20000, 5000, 6000],
      ["gemini", 15000, 2500, 5000],
      ["codex", 8000, 2000, 1500]
    ]) {
      const evRes = await apiFetch(`${baseUrl}/api/telemetry/event`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          harness,
          enclave: "commerce",
          repo: "api-service",
          tokens_in: tIn,
          tokens_out: tOut,
          tokens_saved: tSav,
          files: harness === "claude" ? ["src/webhooks/stripe.mjs", "src/retry.mjs"] : ["README.md"],
          summary: `Session work via ${harness}`
        })
      });
      assert.equal(evRes.status, 201);
    }

    const dashBeforePromote = await (await apiFetch(`${baseUrl}/api/dashboard?enclave=commerce&refresh=1`)).json();
    assert.equal(dashBeforePromote.board_flow.done, 1);
    assert.equal(dashBeforePromote.board_flow.backlog, 1);
    assert.equal(dashBeforePromote.board_flow.completion_rate, 50);
    assert.ok(dashBeforePromote.tokens_spend.total_tokens >= 67500);
    assert.ok(dashBeforePromote.tokens_spend.estimated_spend_usd > 0);
    assert.ok(dashBeforePromote.tokens_spend.estimated_savings_usd > 0);
    assert.equal(dashBeforePromote.tokens_spend.by_harness.length, 4);
    for (const hKey of ["antigravity", "claude", "gemini", "codex"]) {
      const row = dashBeforePromote.tokens_spend.by_harness.find(h => h.id === hKey);
      assert.ok(row && row.total_tokens > 0, `Harness ${hKey} should have recorded tokens`);
    }

    // Verify stalled-project nudge detected backdated legacy-checkout repo
    const stalled = dashBeforePromote.stalled_projects.find(p => p.repo === "legacy-checkout");
    assert.ok(stalled, "Stalled-project detector must surface backdated unshipped repo 'legacy-checkout'");
    assert.ok(stalled.age_days >= 14);
    assert.ok(stalled.days_since_last_commit >= 7);

    // 1-click closing ticket from stalled-project nudge
    const nudgeRes = await apiFetch(`${baseUrl}/api/nudges/create-ticket`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        enclave: "commerce",
        repo: stalled.repo,
        title: stalled.suggested_ticket_title,
        reason: stalled.reason
      })
    });
    assert.equal(nudgeRes.status, 201);
    const nudgeJson = await nudgeRes.json();
    assert.ok(nudgeJson.ticket.repos.includes("legacy-checkout"));

    // Promote Claude session from Session CV feed -> creates ticket & becomes idempotent on repeat
    const claudeSess = dashBeforePromote.sessions.find(s => s.harness === "claude");
    assert.ok(claudeSess);
    assert.equal(claudeSess.suggest_ticket, true);
    const promRes = await apiFetch(`${baseUrl}/api/sessions/${encodeURIComponent(claudeSess.id)}/promote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}"
    });
    assert.equal(promRes.status, 201);
    const promJson = await promRes.json();
    assert.equal(promJson.already_promoted, false);
    assert.match(promJson.ticket.description, /src\/webhooks\/stripe\.mjs/);

    const promAgain = await apiFetch(`${baseUrl}/api/sessions/${encodeURIComponent(claudeSess.id)}/promote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}"
    });
    assert.equal(promAgain.status, 200);
    assert.equal((await promAgain.json()).already_promoted, true);

    // Verify enclave completion history recorded into history.jsonl and exposed via /api/state
    const stEnd = await (await apiFetch(`${baseUrl}/api/state?enclave=commerce`)).json();
    assert.ok(stEnd.dashboard);
    assert.ok(Array.isArray(stEnd.brain.history));
    assert.ok(stEnd.brain.history.some(h => h.event === "ticket_completed" && h.ticket_id === intakeJson.ticket.id));
    assert.ok(stEnd.brain.history.some(h => h.event === "session_promoted" && h.session_id === claudeSess.id));

    // Verify CLI intake & telemetry summary commands in isolated fakeHome
    const cliIntake = spawnSync("node", [CLI, "intake", "Polish onboarding UI copy", "--enclave", "commerce", "--json"], {
      cwd: wsDir,
      env: { ...process.env, HOME: fakeHome },
      encoding: "utf8"
    });
    assert.equal(cliIntake.status, 0, cliIntake.stderr);
    const cliIntakeOut = JSON.parse(cliIntake.stdout);
    assert.match(cliIntakeOut.ticket.title, /Polish onboarding UI copy/);
  } finally {
    srv.close();
    process.env.HOME = prevHome;
    fs.rmSync(fakeHome, { recursive: true, force: true });
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});

test("Source-aware harness provenance across detectInitiatingHarness, CLI, hooks promotion, Control Plane UI API & installer probe", async () => {
  // 1. Unit assertions for detectInitiatingHarness & normalizeHarness (zero hardcoded gemini/antigravity bleed)
  assert.equal(normalizeHarness(""), "unknown");
  assert.equal(detectInitiatingHarness({}, [], ""), "unknown");
  assert.notEqual(detectInitiatingHarness({}, [], ""), "gemini");
  assert.equal(detectInitiatingHarness({}, [], "ui"), "ui");
  assert.equal(detectInitiatingHarness({ CLAUDECODE: "1" }, [], ""), "claude");
  assert.equal(detectInitiatingHarness({ CLAUDE_CODE_ENTRYPOINT: "cli" }, [], ""), "claude");
  assert.equal(detectInitiatingHarness({ ANTIGRAVITY_SESSION_ID: "agy-1", GEMINI_CLI: "1" }, [], ""), "antigravity");
  assert.equal(detectInitiatingHarness({ CODEX_THREAD_ID: "cdx-1" }, [], ""), "codex");
  assert.equal(detectInitiatingHarness({ GEMINI_CLI: "1" }, [], ""), "gemini");
  assert.equal(detectInitiatingHarness({ GEMINI_CLI: "1", LOOPCRAFT_HARNESS: "claude" }, [], ""), "claude");
  assert.equal(detectInitiatingHarness({ CLAUDECODE: "1" }, ["--harness", "codex"], ""), "codex");

  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "lc-prov-home-"));
  const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), "lc-prov-ws-"));
  fs.mkdirSync(path.join(wsDir, ".git"), { recursive: true });
  const prevHome = process.env.HOME;
  const cleanEnv = { PATH: process.env.PATH || "/usr/bin:/bin", HOME: fakeHome, TMPDIR: process.env.TMPDIR || os.tmpdir() };

  const initRes = runCli([
    "init", "--yes", "--no-ui", "--no-skill-install",
    "--path", wsDir, "--enclave", "prov", "--mode", "solo"
  ], cleanEnv, wsDir);
  assert.equal(initRes.status, 0, initRes.stderr);

  // 2. CLI spawned from Claude Code stamps claude provenance (never gemini)
  const claudeTelem = runCli([
    "telemetry", "log", "--enclave", "prov", "--repo", "prov",
    "--files", "src/auth.mjs", "--summary", "Claude initiated fix", "--json"
  ], { ...cleanEnv, CLAUDECODE: "1" }, wsDir);
  assert.equal(claudeTelem.status, 0, claudeTelem.stderr);
  const claudeTelemOut = JSON.parse(claudeTelem.stdout);
  assert.equal(claudeTelemOut.event.harness, "claude");
  assert.equal(claudeTelemOut.event.initiated_by, "claude");
  assert.equal(claudeTelemOut.session.harness, "claude");
  assert.equal(claudeTelemOut.session.initiated_by, "claude");

  const claudeTicketRes = runCli([
    "ticket", "create", "Verify Claude provenance ticket", "--enclave", "prov", "--json"
  ], { ...cleanEnv, CLAUDECODE: "1" }, wsDir);
  assert.equal(claudeTicketRes.status, 0, claudeTicketRes.stderr);
  const claudeTicket = JSON.parse(claudeTicketRes.stdout);
  assert.equal(claudeTicket.harness, "claude");
  assert.equal(claudeTicket.initiated_by, "claude");

  // 3. CLI spawned from Antigravity stamps antigravity provenance (never gemini)
  const agyTelem = runCli([
    "telemetry", "log", "--enclave", "prov", "--repo", "prov",
    "--files", "src/ui.mjs", "--summary", "Antigravity initiated polish", "--json"
  ], { ...cleanEnv, ANTIGRAVITY_SESSION_ID: "agy-99" }, wsDir);
  assert.equal(agyTelem.status, 0, agyTelem.stderr);
  const agyTelemOut = JSON.parse(agyTelem.stdout);
  assert.equal(agyTelemOut.event.harness, "antigravity");
  assert.equal(agyTelemOut.event.initiated_by, "antigravity");

  // 4. Control Plane API + Probe + Session Promotion preserve exact provenance
  process.env.HOME = fakeHome;
  const srv = createControlPlaneServer({ defaultCwd: wsDir });
  await new Promise(resolve => srv.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${srv.address().port}`;
  const apiFetch = makeAuthedFetch(srv);
  try {
    const uiTkRes = await apiFetch(`${baseUrl}/api/tickets`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enclave: "prov", title: "UI initiated backlog item" })
    });
    assert.equal(uiTkRes.status, 201);
    const uiTk = (await uiTkRes.json()).ticket;
    assert.equal(uiTk.initiated_by, "ui");
    assert.equal(uiTk.harness, "");

    const uiIntakeRes = await apiFetch(`${baseUrl}/api/intake`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enclave: "prov", text: "Add dark mode contrast check" })
    });
    assert.equal(uiIntakeRes.status, 201);
    const uiIntake = await uiIntakeRes.json();
    assert.equal(uiIntake.ticket.initiated_by, "ui");
    assert.equal(uiIntake.routing.initiated_by, "ui");

    const promRes = await apiFetch(`${baseUrl}/api/sessions/${encodeURIComponent(claudeTelemOut.session.id)}/promote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}"
    });
    assert.equal(promRes.status, 201);
    const promTk = (await promRes.json()).ticket;
    assert.equal(promTk.harness, "claude");
    assert.equal(promTk.initiated_by, "claude");

    const probeClaude = probeEnvironment({ HOME: fakeHome, CLAUDECODE: "1" }, []);
    assert.equal(probeClaude.initiating_harness, "claude");
    assert.equal(probeClaude.runtimes[0].id, "claude");
    assert.equal(probeClaude.runtimes[0].primary, true);
    assert.equal(probeClaude.runtimes.find(r => r.id === "claude")?.primary, true);
    assert.equal(probeClaude.runtimes.find(r => r.id === "gemini")?.primary, false);

    const probeCodex = probeEnvironment({ HOME: fakeHome, CODEX_THREAD_ID: "t-1" }, []);
    assert.equal(probeCodex.initiating_harness, "codex");
    assert.equal(probeCodex.runtimes[0].id, "codex");
    assert.equal(probeCodex.runtimes[0].primary, true);

    // 5. Session stop cleans active marker + all active sessions so /api/state reports active_sessions_count: 0
    const startRes = runCli(["session", "start"], { ...cleanEnv, CLAUDECODE: "1" }, wsDir);
    assert.equal(startRes.status, 0, startRes.stderr);
    assert.ok(fs.existsSync(path.join(wsDir, ".loop", "session.active")));

    // Add a second active session from another harness in the same enclave/repo
    const extraTelem = runCli([
      "telemetry", "log", "--enclave", "prov", "--repo", path.basename(wsDir),
      "--summary", "Secondary harness active session", "--json"
    ], { ...cleanEnv, ANTIGRAVITY_SESSION_ID: "agy-active" }, wsDir);
    assert.equal(extraTelem.status, 0, extraTelem.stderr);

    const beforeStopState = await (await apiFetch(`${baseUrl}/api/state?enclave=prov`)).json();
    assert.ok(beforeStopState.dashboard.tokens_spend.active_sessions_count >= 1);

    const stopRes = runCli(["session", "stop"], { ...cleanEnv, CODEX_THREAD_ID: "cdx-stop" }, wsDir);
    assert.equal(stopRes.status, 0, stopRes.stderr);
    assert.equal(fs.existsSync(path.join(wsDir, ".loop", "session.active")), false);

    const afterStopState = await (await apiFetch(`${baseUrl}/api/state?enclave=prov`)).json();
    assert.equal(afterStopState.dashboard.tokens_spend.active_sessions_count, 0);

    // 6. loopcraft init --help / -h exits 0 cleanly without creating .installed.json or launching installer
    const helpHome = fs.mkdtempSync(path.join(os.tmpdir(), "lc-init-help-"));
    try {
      for (const flag of ["--help", "-h"]) {
        const hRes = runCli(["init", flag], { ...cleanEnv, HOME: helpHome }, wsDir);
        assert.equal(hRes.status, 0, hRes.stderr);
        assert.match(hRes.stdout, /loopcraft init \[options\]/);
        assert.match(hRes.stdout, /--upgrade/);
        assert.equal(fs.existsSync(path.join(helpHome, ".loopcraft", ".installed.json")), false);
      }
    } finally {
      fs.rmSync(helpHome, { recursive: true, force: true });
    }
  } finally {
    srv.close();
    process.env.HOME = prevHome;
    fs.rmSync(fakeHome, { recursive: true, force: true });
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});

test("be-ambitious optional Studio skill: catalog preset recommendations and opt-in routing", () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "lc-be-ambitious-home-"));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lc-be-ambitious-ws-"));
  const prevHome = process.env.HOME;
  const env = { ...process.env, HOME: fakeHome };

  try {
    process.env.HOME = fakeHome;

    for (const archetype of ["ceo", "founder", "lead"]) {
      const recs = computeSkillRecommendations({ archetype });
      const sk = recs.find(s => s.id === "be-ambitious");
      assert.ok(sk, `be-ambitious should exist in catalog for ${archetype}`);
      assert.equal(sk.tier, "optional");
      assert.equal(sk.recommended, true, `be-ambitious should be recommended for ${archetype}`);
      assert.equal(sk.install, "npx skills add robonuggets/be-ambitious -g -y");
      assert.deepEqual(sk.roles, ["studio"]);
    }

    for (const archetype of ["fullstack", "backend", "frontend"]) {
      const recs = computeSkillRecommendations({ archetype });
      const sk = recs.find(s => s.id === "be-ambitious");
      assert.ok(sk, `be-ambitious should exist in catalog for ${archetype}`);
      assert.equal(sk.tier, "optional");
      assert.equal(sk.recommended, false, `be-ambitious should NOT be auto-recommended for ${archetype}`);
    }

    const rMatch = runCli(["route", "--intent", "aim higher and raise the bar on our checkout flow", "--json"], env, tmpDir);
    assert.equal(rMatch.status, 0, rMatch.stderr);
    const routedMatch = JSON.parse(rMatch.stdout);
    const allMatched = [...(routedMatch.mounted || []), ...(routedMatch.recommended_missing || [])];
    const matchedSkill = allMatched.find(s => s.id === "be-ambitious");
    assert.ok(matchedSkill, "be-ambitious should route on explicit opt-in intent");
    assert.deepEqual(matchedSkill.roles, ["studio"]);

    const rPlain = runCli(["route", "--intent", "fix typo in login button", "--json"], env, tmpDir);
    assert.equal(rPlain.status, 0, rPlain.stderr);
    const routedPlain = JSON.parse(rPlain.stdout);
    const allPlain = [...(routedPlain.mounted || []), ...(routedPlain.recommended_missing || [])];
    assert.equal(allPlain.some(s => s.id === "be-ambitious"), false, "be-ambitious should stay off for ordinary bugfixes");
  } finally {
    process.env.HOME = prevHome;
    fs.rmSync(fakeHome, { recursive: true, force: true });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
