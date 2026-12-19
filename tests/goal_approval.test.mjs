import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createControlPlaneServer } from "../runtime/server.mjs";
import { createGoal, getGoal } from "../runtime/goals.mjs";
import { buildApprovalPlan, approveGoal } from "../runtime/goal_approval.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(__dirname, "..", "runtime", "cli.mjs");

function runCli(args, env, cwd) {
  return spawnSync(process.execPath, [CLI, ...args], { env, cwd, encoding: "utf8" });
}

test("Goals Slice 3 Approval Gate: profile confirmation, $0/mo free-tier plan, paid guard & greenfield scaffold", () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "lc-gapp-home-"));
  const targetScaffold = path.join(fakeHome, "projects", "django-fx");
  const prevHome = process.env.HOME;

  try {
    process.env.HOME = fakeHome;

    const g = createGoal({
      title: "Django Framework X",
      summary: "Build reusable Django toolkit",
      target_type: "greenfield",
      kind: "mvp",
      profile: "governed",
      autonomy_mode: "end_to_end",
      budget_cap_usd: 25
    });

    const plan = buildApprovalPlan(g.id, { checkAuth: false });
    assert.match(plan.profile_prompt, /Are you happy to stay in the 'governed' profile/i);
    assert.equal(plan.cost_plan.estimated_monthly_usd, 0);
    assert.equal(plan.cost_plan.free_tier_only_default, true);
    assert.ok(plan.delegated_auth.length >= 3);
    assert.equal(plan.default_capabilities.allow_paid_services, false);

    // Must confirm profile
    assert.throws(
      () => approveGoal(g.id, { profile_confirmed: false }),
      /confirm the LoopCraft profile/i
    );

    // Must uncheck free_tier_only before allowing paid services
    assert.throws(
      () => approveGoal(g.id, {
        profile_confirmed: true,
        free_tier_only: true,
        capabilities: { allow_paid_services: true }
      }),
      /free_tier_only/i
    );

    // Approve & auto-scaffold greenfield repo + enclave
    const approved = approveGoal(g.id, {
      profile_confirmed: true,
      profile: "autonomous",
      autonomy_mode: "end_to_end",
      budget_cap_usd: 30,
      free_tier_only: true,
      scaffold_now: true,
      target_dir: targetScaffold,
      enclave_name: "django-fx",
      capabilities: {
        scaffold_repo: true,
        write_code: true,
        run_qa_security: true,
        git_push_pr: true,
        provision_free_infra: true,
        allow_paid_services: false
      }
    });
    assert.equal(approved.goal.status, "approved");
    assert.equal(approved.goal.profile, "autonomous");
    assert.equal(approved.goal.target_type, "repo");
    assert.equal(approved.goal.enclave, "django-fx");
    assert.ok(fs.existsSync(path.join(targetScaffold, ".git")));
    assert.ok(fs.existsSync(path.join(targetScaffold, ".gitignore")));
    assert.ok(fs.existsSync(path.join(targetScaffold, "README.md")));
    assert.equal(getGoal(g.id).approval.profile_confirmed, true);
  } finally {
    process.env.HOME = prevHome;
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }
});

test("Goals Slice 3 CLI & HTTP API: approval plan, approve endpoint & UI hooks", async () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "lc-gapp-api-home-"));
  const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), "lc-gapp-api-ws-"));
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
    assert.match(html, /Approval Gate &amp; Free-Tier Infra Plan/);
    assert.match(html, /loadGoalApprovalPlan/);
    assert.match(html, /submitGoalApproval/);

    const created = await (await apiFetch(`${baseUrl}/api/goals`, {
      method: "POST",
      body: JSON.stringify({ title: "Commercialise GradeMap", target_type: "directory", target_path: wsDir, enclave: "gm" })
    })).json();
    const gid = created.goal.id;

    const planRes = await (await apiFetch(`${baseUrl}/api/goals/${gid}/approval/plan?check_auth=0`)).json();
    assert.equal(planRes.ok, true);
    assert.equal(planRes.plan.cost_plan.estimated_monthly_usd, 0);

    const denyRes = await apiFetch(`${baseUrl}/api/goals/${gid}/approve`, {
      method: "POST",
      body: JSON.stringify({ profile_confirmed: false })
    });
    assert.equal(denyRes.status, 400);

    const okRes = await (await apiFetch(`${baseUrl}/api/goals/${gid}/approve`, {
      method: "POST",
      body: JSON.stringify({
        profile_confirmed: true,
        profile: "autonomous",
        autonomy_mode: "end_to_end",
        free_tier_only: true
      })
    })).json();
    assert.equal(okRes.ok, true);
    assert.equal(okRes.goal.status, "approved");

    // CLI plan smoke test
    const rPlan = runCli(["goal", "plan", gid, "--no-auth-check", "--json"], env, wsDir);
    assert.equal(rPlan.status, 0, rPlan.stderr);
    assert.equal(JSON.parse(rPlan.stdout).cost_plan.estimated_monthly_usd, 0);
  } finally {
    srv.close();
    process.env.HOME = prevHome;
    fs.rmSync(fakeHome, { recursive: true, force: true });
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});
