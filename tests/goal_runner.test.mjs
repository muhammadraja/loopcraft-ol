import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createControlPlaneServer } from "../runtime/server.mjs";
import { createGoal, addGoalMilestone, getGoal } from "../runtime/goals.mjs";
import { approveGoal } from "../runtime/goal_approval.mjs";
import { runGoal } from "../runtime/goal_runner.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(__dirname, "..", "runtime", "cli.mjs");

function runCli(args, env, cwd) {
  return spawnSync(process.execPath, [CLI, ...args], { env, cwd, encoding: "utf8" });
}

test("Goals Slice 4 Runner: approval guard, dry-run, milestone-by-milestone, A-to-Z completion & hard budget cap halt", () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "lc-grun-home-"));
  const prevHome = process.env.HOME;

  try {
    process.env.HOME = fakeHome;

    // 1. Unapproved goal cannot run
    const g = createGoal({
      title: "Commercialise GradeMap AI",
      target_type: "greenfield",
      kind: "launch",
      profile: "autonomous",
      autonomy_mode: "milestone",
      budget_cap_usd: 1.0
    });
    const m1 = addGoalMilestone(g.id, { title: "Build MVP API", category: "backend" });
    const m2 = addGoalMilestone(g.id, { title: "Deploy Free-Tier", category: "deploy" });
    assert.ok(m1.milestone.id && m2.milestone.id);

    assert.throws(() => runGoal(g.id, { dryRun: true, notify: false }), /Approval Gate/i);

    // 2. Approve goal
    approveGoal(g.id, {
      profile_confirmed: true,
      profile: "autonomous",
      autonomy_mode: "milestone",
      budget_cap_usd: 1.0,
      free_tier_only: true
    });

    // 3. Dry run leaves milestones pending & appends run history
    const dry = runGoal(g.id, { dryRun: true, notify: false });
    assert.equal(dry.ok, true);
    assert.equal(dry.stopped_reason, "dry_run");
    assert.equal(dry.runs.length, 1);
    assert.equal(getGoal(g.id).milestones[0].status, "pending");
    assert.equal(getGoal(g.id).run_history.length, 1);

    // 4. Milestone-by-milestone runs exactly one milestone & tracks spend
    const okRunner = () => ({ ok: true, stdout: "Implemented cleanly.", usage: { cost_usd: 0.4, model: "mock" } });
    const step1 = runGoal(g.id, { mode: "milestone", runner: okRunner, notify: false });
    assert.equal(step1.ok, true);
    assert.equal(step1.runs.length, 1);
    assert.equal(getGoal(g.id).milestones_done, 1);
    assert.equal(getGoal(g.id).spent_usd, 0.4);
    assert.equal(getGoal(g.id).status, "in_progress");

    // 5. Completing final milestone completes goal & triggers needs_celebration
    const step2 = runGoal(g.id, { mode: "end_to_end", runner: okRunner, notify: false });
    assert.equal(step2.ok, true);
    assert.equal(step2.stopped_reason, "goal_completed");
    assert.equal(getGoal(g.id).status, "completed");
    assert.equal(getGoal(g.id).needs_celebration, true);
    assert.equal(getGoal(g.id).spent_usd, 0.8);

    // 6. Hard budget cap halts A-to-Z execution immediately
    const gCap = createGoal({
      title: "Budget Capped Goal",
      target_type: "greenfield",
      kind: "mvp",
      profile: "autonomous",
      autonomy_mode: "end_to_end",
      budget_cap_usd: 0.5
    });
    addGoalMilestone(gCap.id, { title: "Step 1", category: "backend" });
    addGoalMilestone(gCap.id, { title: "Step 2", category: "frontend" });
    approveGoal(gCap.id, {
      profile_confirmed: true,
      profile: "autonomous",
      autonomy_mode: "end_to_end",
      budget_cap_usd: 0.5,
      free_tier_only: true
    });

    const capOut = runGoal(gCap.id, {
      mode: "end_to_end",
      runner: () => ({ ok: true, stdout: "Done step", usage: { cost_usd: 0.6 } }),
      notify: false
    });
    assert.equal(capOut.ok, false);
    assert.equal(capOut.stopped_reason, "budget_exceeded");
    assert.equal(capOut.runs.length, 1);
    assert.equal(getGoal(gCap.id).milestones_done, 1);

    // Subsequent run halts before executing anything
    const haltedAgain = runGoal(gCap.id, { mode: "end_to_end", runner: okRunner, notify: false });
    assert.equal(haltedAgain.ok, false);
    assert.equal(haltedAgain.stopped_reason, "budget_exceeded");
    assert.equal(haltedAgain.runs.length, 0);
  } finally {
    process.env.HOME = prevHome;
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }
});

test("Goals Slice 4 CLI & HTTP API: run endpoint, dry-run & UI hooks", async () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "lc-grun-api-home-"));
  const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), "lc-grun-api-ws-"));
  const prevHome = process.env.HOME;
  const env = { ...process.env, HOME: fakeHome };
  process.env.HOME = fakeHome;

  const srv = createControlPlaneServer({ defaultCwd: wsDir });
  await new Promise(resolve => srv.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${srv.address().port}`;
  const apiFetch = (url, opts = {}) => fetch(url, {
    ...opts,
    headers: { "X-LoopCraft-Token": srv.apiToken, "Content-Type": "application/json", ...(opts.headers || {}) }
  });

  try {
    const html = await (await fetch(`${baseUrl}/?mode=app`)).text();
    assert.match(html, /Autonomous Goal Runner/);
    assert.match(html, /triggerGoalRun/);
    assert.match(html, /Run A-to-Z/);

    const created = await (await apiFetch(`${baseUrl}/api/goals`, {
      method: "POST",
      body: JSON.stringify({ title: "CLI Run Goal", target_type: "greenfield", budget_cap_usd: 10 })
    })).json();
    const gid = created.goal.id;

    await apiFetch(`${baseUrl}/api/goals/${gid}/milestones`, {
      method: "POST",
      body: JSON.stringify({ title: "First Deliverable", category: "backend" })
    });
    await apiFetch(`${baseUrl}/api/goals/${gid}/approve`, {
      method: "POST",
      body: JSON.stringify({ profile_confirmed: true, profile: "autonomous", autonomy_mode: "milestone", free_tier_only: true })
    });

    const dryApi = await (await apiFetch(`${baseUrl}/api/goals/${gid}/run`, {
      method: "POST",
      body: JSON.stringify({ mode: "milestone", dry_run: true, notify: false })
    })).json();
    assert.equal(dryApi.ok, true);
    assert.equal(dryApi.stopped_reason, "dry_run");

    const rCli = runCli(["goal", "run", gid, "--dry-run", "--no-notify", "--json"], env, wsDir);
    assert.equal(rCli.status, 0, rCli.stderr);
    assert.equal(JSON.parse(rCli.stdout).stopped_reason, "dry_run");
  } finally {
    srv.close();
    process.env.HOME = prevHome;
    fs.rmSync(fakeHome, { recursive: true, force: true });
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});
