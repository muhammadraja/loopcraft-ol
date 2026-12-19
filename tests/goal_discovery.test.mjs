import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createControlPlaneServer } from "../runtime/server.mjs";
import { createGoal, getGoal } from "../runtime/goals.mjs";
import {
  buildDiscoveryQuestions,
  runGoalDiscovery,
  applyDiscoveryToGoal
} from "../runtime/goal_discovery.mjs";
import { listTickets } from "../runtime/store.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(__dirname, "..", "runtime", "cli.mjs");

function runCli(args, env, cwd) {
  return spawnSync(process.execPath, [CLI, ...args], { env, cwd, encoding: "utf8" });
}

test("Goals Slice 2 Discovery Studio: tailored questions, AI mock & offline verdicts, and roadmap -> Kanban tickets", () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "lc-gdisc-home-"));
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "lc-gdisc-repo-"));
  const prevHome = process.env.HOME;

  try {
    process.env.HOME = fakeHome;
    fs.mkdirSync(path.join(repoDir, ".git"), { recursive: true });
    fs.writeFileSync(path.join(repoDir, "manage.py"), "#!/usr/bin/env python3\n", "utf8");

    const gLaunch = createGoal({
      title: "Commercialise GradeMap AI",
      summary: "Turn local grading app into a paid SaaS MVP",
      kind: "launch",
      target_path: repoDir,
      enclave: "grademap",
      start_date: "2026-12-19",
      target_date: "2027-02-01",
      budget_cap_usd: 25
    });

    // 1. Tailored questions detect Django signal & commercial phrasing
    const qOut = buildDiscoveryQuestions(gLaunch);
    assert.ok(qOut.signals.includes("django"));
    assert.equal(qOut.questions.length, 5);
    assert.match(qOut.questions[1].label, /competitors/i);

    // 2. Offline fallback returns structured GO verdict when well-scoped
    const offOut = runGoalDiscovery(gLaunch.id, {
      useAi: false,
      answers: {
        intent_user: "Solo teachers spending 3 hours weekly grading manually",
        market_edge: "Runs locally in 10 seconds with privacy-first offline reports",
        success_metric: "5 paying pilot users by Feb 2027",
        mvp_cutline: "Auth, grading upload, Stripe checkout; cut mobile app",
        constraints_risk: "Free-tier hosting only, 6 hrs/week"
      }
    });
    assert.equal(offOut.discovery.engine, "local-advisor");
    assert.equal(offOut.discovery.verdict, "go");
    assert.equal(offOut.goal.status, "discovery");
    assert.ok(offOut.discovery.suggested_milestones.length >= 4);

    // 3. No-Go signal triggers no_go verdict
    const gBad = createGoal({ title: "Throwaway clone", kind: "mvp", target_type: "greenfield" });
    const badOut = runGoalDiscovery(gBad.id, {
      useAi: false,
      answers: { intent_user: "nobody wants this duplicate tool" }
    });
    assert.equal(badOut.discovery.verdict, "no_go");

    // 4. Pivot signal when answers are sparse
    const gVague = createGoal({ title: "Build something big", kind: "launch", target_type: "greenfield" });
    const pivotOut = runGoalDiscovery(gVague.id, { useAi: false, answers: {} });
    assert.equal(pivotOut.discovery.verdict, "pivot");

    // 5. Delegated AI runner path parses fenced JSON cleanly
    const mockRunner = () => ({
      ok: true,
      stdout: "```json\n" + JSON.stringify({
        verdict: "go",
        confidence: 88,
        verdict_rationale: "Strong local-first privacy wedge for UK teachers.",
        market_and_competition: "Outperforms cloud graders on latency and GDPR simplicity.",
        risks: ["School procurement cycles can lag."],
        recommended_mvp_scope: ["Upload rubric", "Instant feedback PDF", "Stripe Checkout"],
        roadmap_summary: "2-sprint ship on free-tier hosting.",
        suggested_milestones: [
          { title: "Build rubric upload API", description: "Django endpoint + validation", category: "backend", due_date: "2027-01-05" },
          { title: "Ship teacher landing page", description: "Clear pricing CTA", category: "frontend", due_date: "2027-01-15" }
        ]
      }) + "\n```"
    });
    const aiOut = runGoalDiscovery(gLaunch.id, { useAi: true, runner: mockRunner, answers: { intent_user: "Teachers" } });
    assert.match(aiOut.discovery.engine, /^ai:/);
    assert.equal(aiOut.discovery.confidence, 88);
    assert.equal(aiOut.discovery.suggested_milestones.length, 2);

    // 6. Apply suggested milestones & auto-create linked Kanban tickets
    const applied = applyDiscoveryToGoal(gLaunch.id, { selectedIndexes: [0, 1], createTickets: true });
    assert.equal(applied.added_milestones.length, 2);
    assert.equal(applied.created_tickets.length, 2);
    assert.ok(applied.added_milestones[0].ticket_id);
    const tickets = listTickets("grademap");
    assert.equal(tickets.length, 2);
    assert.match(tickets[0].title, /\[Goal\]/);

    // Re-applying same milestones deduplicates cleanly
    const dupApply = applyDiscoveryToGoal(gLaunch.id, { selectedIndexes: [0, 1], createTickets: true });
    assert.equal(dupApply.added_milestones.length, 0);
    assert.equal(dupApply.created_tickets.length, 0);
  } finally {
    process.env.HOME = prevHome;
    fs.rmSync(fakeHome, { recursive: true, force: true });
    fs.rmSync(repoDir, { recursive: true, force: true });
  }
});

test("Goals Slice 2 CLI & HTTP API: questions, discovery analysis, apply & UI hooks", async () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "lc-gdisc-api-home-"));
  const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), "lc-gdisc-api-ws-"));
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
    assert.match(html, /AI Discovery Studio/);
    assert.match(html, /loadGoalDiscoveryQuestions/);
    assert.match(html, /applyGoalDiscovery/);

    const created = await (await apiFetch(`${baseUrl}/api/goals`, {
      method: "POST",
      body: JSON.stringify({ title: "Django Framework for X", target_type: "greenfield", kind: "mvp", target_date: "2027-03-01", enclave: "djx" })
    })).json();
    const gid = created.goal.id;

    const qRes = await (await apiFetch(`${baseUrl}/api/goals/${gid}/discovery/questions`)).json();
    assert.equal(qRes.ok, true);
    assert.equal(qRes.questions.length, 5);

    const dRes = await (await apiFetch(`${baseUrl}/api/goals/${gid}/discovery`, {
      method: "POST",
      body: JSON.stringify({
        use_ai: false,
        answers: {
          intent_user: "Python backend teams",
          market_edge: "Zero-boilerplate async defaults",
          success_metric: "Published v0.1 package with docs",
          mvp_cutline: "Core router + CLI generator",
          constraints_risk: "MIT licensed, zero paid infra"
        }
      })
    })).json();
    assert.equal(dRes.ok, true);
    assert.equal(dRes.discovery.verdict, "go");

    const aRes = await (await apiFetch(`${baseUrl}/api/goals/${gid}/discovery/apply`, {
      method: "POST",
      body: JSON.stringify({ selected_indexes: [0, 1], create_tickets: true })
    })).json();
    assert.equal(aRes.ok, true);
    assert.equal(aRes.added_milestones.length, 2);
    assert.equal(aRes.created_tickets.length, 2);
    assert.equal(getGoal(gid).milestones.length, 2);

    // CLI offline discover smoke test
    const rCliQ = runCli(["goal", "discover", gid, "--questions", "--json"], env, wsDir);
    assert.equal(rCliQ.status, 0, rCliQ.stderr);
    assert.equal(JSON.parse(rCliQ.stdout).questions.length, 5);
  } finally {
    srv.close();
    process.env.HOME = prevHome;
    fs.rmSync(fakeHome, { recursive: true, force: true });
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});
