import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createControlPlaneServer } from "../runtime/server.mjs";
import {
  createGoal,
  listGoals,
  getGoal,
  updateGoal,
  deleteGoal,
  addGoalMilestone,
  updateGoalMilestone,
  deleteGoalMilestone,
  markGoalCelebrated,
  computeGoalsSummary,
  detectTargetTypeFromPath
} from "../runtime/goals.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(__dirname, "..", "runtime", "cli.mjs");

function runCli(args, env, cwd) {
  return spawnSync(process.execPath, [CLI, ...args], { env, cwd, encoding: "utf8" });
}

test("Goals Slice 1 store: repo/dir/greenfield types, timelines, stalled nudges, budget caps, milestones & celebration", () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "lc-goals-home-"));
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "lc-goals-repo-"));
  const plainDir = fs.mkdtempSync(path.join(os.tmpdir(), "lc-goals-dir-"));
  const prevHome = process.env.HOME;

  try {
    process.env.HOME = fakeHome;
    fs.mkdirSync(path.join(repoDir, ".git"), { recursive: true });

    assert.equal(detectTargetTypeFromPath(repoDir), "repo");
    assert.equal(detectTargetTypeFromPath(plainDir), "directory");
    assert.equal(detectTargetTypeFromPath(""), "greenfield");

    // 1. Existing repo goal with budget cap & overdue target date
    const gRepo = createGoal({
      title: "Commercialise GradeMap AI",
      summary: "Billing, landing page, and onboarding launch",
      kind: "launch",
      target_path: repoDir,
      enclave: "grademap",
      start_date: "2026-11-01",
      target_date: "2026-12-01",
      autonomy_mode: "end_to_end",
      profile: "autonomous",
      budget_cap_usd: 20,
      spent_usd: 21.5
    });
    assert.equal(gRepo.target_type, "repo");
    assert.equal(gRepo.autonomy_mode, "end_to_end");
    assert.equal(gRepo.profile, "autonomous");
    assert.equal(gRepo.budget_exceeded, true);

    // 2. Greenfield goal with no repo yet
    const gGreen = createGoal({
      title: "Django Framework for X",
      target_type: "greenfield",
      kind: "mvp",
      start_date: "2026-12-10",
      target_date: "2027-02-15",
      budget_cap_usd: 15,
      stale_after_days: 5,
      last_activity_at: "2026-12-01T00:00:00.000Z"
    });
    assert.equal(gGreen.target_type, "greenfield");
    assert.equal(gGreen.target_path, "");

    // Verify stalled & overdue summary using deterministic `now`
    const now = new Date("2026-12-19T12:00:00.000Z");
    const listed = listGoals({ now });
    assert.equal(listed.length, 2);
    const repoEnriched = listed.find(g => g.id === gRepo.id);
    const greenEnriched = listed.find(g => g.id === gGreen.id);
    assert.equal(repoEnriched.is_overdue, true);
    assert.equal(repoEnriched.pace_status, "overdue");
    assert.equal(greenEnriched.is_stalled, true);
    assert.equal(greenEnriched.pace_status, "stalled");

    const summary = computeGoalsSummary(listed);
    assert.equal(summary.total, 2);
    assert.equal(summary.active, 2);
    assert.equal(summary.overdue, 1);
    assert.equal(summary.stalled, 1);
    assert.equal(summary.budget_exceeded, 1);
    assert.ok(summary.alerts.some(a => a.kind === "overdue" && a.goal_id === gRepo.id));
    assert.ok(summary.alerts.some(a => a.kind === "budget" && a.goal_id === gRepo.id));
    assert.ok(summary.alerts.some(a => a.kind === "stalled" && a.goal_id === gGreen.id));

    // 3. Milestones auto-complete goal & trigger celebration
    const m1 = addGoalMilestone(gGreen.id, { title: "Core routing", category: "backend" });
    const m2 = addGoalMilestone(gGreen.id, { title: "Docs & release", category: "docs" });
    assert.equal(m2.goal.milestones_total, 2);

    const step1 = updateGoalMilestone(gGreen.id, m1.milestone.id, { status: "done" });
    assert.equal(step1.goal.progress_pct, 50);
    assert.equal(step1.goal.status, "draft");

    const step2 = updateGoalMilestone(gGreen.id, m2.milestone.id, { status: "done" });
    assert.equal(step2.goal.progress_pct, 100);
    assert.equal(step2.goal.status, "completed");
    assert.equal(step2.goal.needs_celebration, true);

    const cel = markGoalCelebrated(gGreen.id, { milestoneIds: [m1.milestone.id, m2.milestone.id] });
    assert.equal(cel.needs_celebration, false);
    assert.ok(cel.celebrated_at);

    // Reopening a milestone reopens goal & clears celebration
    const reopen = updateGoalMilestone(gGreen.id, m2.milestone.id, { status: "pending" });
    assert.equal(reopen.goal.status, "in_progress");
    assert.equal(reopen.goal.celebrated_at, null);

    // Delete milestone & goal
    deleteGoalMilestone(gGreen.id, m2.milestone.id);
    assert.equal(getGoal(gGreen.id).milestones.length, 1);

    updateGoal(gRepo.id, { status: "paused" });
    assert.equal(getGoal(gRepo.id).pace_status, "paused");

    deleteGoal(gRepo.id);
    assert.equal(getGoal(gRepo.id), null);
  } finally {
    process.env.HOME = prevHome;
    fs.rmSync(fakeHome, { recursive: true, force: true });
    fs.rmSync(repoDir, { recursive: true, force: true });
    fs.rmSync(plainDir, { recursive: true, force: true });
  }
});

test("Goals Slice 1 CLI & HTTP API: full CRUD, milestones, celebrate & UI rendering", async () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "lc-goals-api-home-"));
  const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), "lc-goals-api-ws-"));
  const prevHome = process.env.HOME;
  const env = { ...process.env, HOME: fakeHome };
  process.env.HOME = fakeHome;

  const srv = createControlPlaneServer({ defaultCwd: wsDir });
  await new Promise(resolve => srv.listen(0, "127.0.0.1", resolve));
  const port = srv.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const apiFetch = (url, opts = {}) => fetch(url, {
    ...opts,
    headers: { "X-LoopCraft-Token": srv.apiToken, "Content-Type": "application/json", ...(opts.headers || {}) }
  });

  try {
    // 1. UI contains Goals tab, view, modals & confetti canvas
    const html = await (await fetch(`${baseUrl}/?mode=app`)).text();
    assert.match(html, /data-view="goals"/);
    assert.match(html, /id="view-goals"/);
    assert.match(html, /id="goal-modal"/);
    assert.match(html, /id="goal-detail-modal"/);
    assert.match(html, /id="goal-confetti-canvas"/);

    // 2. CLI create + milestone add/done + list
    const rCreate = runCli([
      "goal", "create", "Launch SaaS MVP",
      "--type", "greenfield",
      "--target", "2027-03-01",
      "--budget", "30",
      "--autonomy", "milestone",
      "--json"
    ], env, wsDir);
    assert.equal(rCreate.status, 0, rCreate.stderr);
    const cliGoal = JSON.parse(rCreate.stdout);
    assert.equal(cliGoal.title, "Launch SaaS MVP");
    assert.equal(cliGoal.budget_cap_usd, 30);

    const rMs = runCli(["goal", "milestone", "add", cliGoal.id, "Ship landing page", "--category", "frontend", "--json"], env, wsDir);
    assert.equal(rMs.status, 0, rMs.stderr);
    const cliMs = JSON.parse(rMs.stdout);
    assert.equal(cliMs.milestone.category, "frontend");

    // 3. HTTP API GET /api/state includes goals & goals_summary
    const state = await (await apiFetch(`${baseUrl}/api/state`)).json();
    assert.equal(state.goals.length, 1);
    assert.equal(state.goals_summary.active, 1);

    // 4. HTTP API PATCH milestone done -> completes goal -> POST celebrate
    const msDoneRes = await (await apiFetch(`${baseUrl}/api/goals/${cliGoal.id}/milestones/${cliMs.milestone.id}`, {
      method: "PATCH",
      body: JSON.stringify({ status: "done" })
    })).json();
    assert.equal(msDoneRes.ok, true);
    assert.equal(msDoneRes.goal.status, "completed");
    assert.equal(msDoneRes.goal.needs_celebration, true);

    const celRes = await (await apiFetch(`${baseUrl}/api/goals/${cliGoal.id}/celebrate`, {
      method: "POST",
      body: JSON.stringify({ milestone_ids: [cliMs.milestone.id] })
    })).json();
    assert.equal(celRes.ok, true);
    assert.equal(celRes.goal.needs_celebration, false);

    // 5. Reject unsafe path traversal goal id
    const badRes = await fetch(`${baseUrl}/api/goals/..%2Fevil`, {
      headers: { "X-LoopCraft-Token": srv.apiToken }
    });
    assert.equal(badRes.status, 400);

    // 6. DELETE goal
    const delRes = await (await apiFetch(`${baseUrl}/api/goals/${cliGoal.id}`, { method: "DELETE" })).json();
    assert.equal(delRes.ok, true);
    const listAfter = await (await apiFetch(`${baseUrl}/api/goals`)).json();
    assert.equal(listAfter.goals.length, 0);
  } finally {
    srv.close();
    process.env.HOME = prevHome;
    fs.rmSync(fakeHome, { recursive: true, force: true });
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});
