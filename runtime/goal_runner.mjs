/**
 * LoopCraft OL — Autonomous Goal Runner (Slice 4)
 * Executes approved Goal milestones sequentially (milestone-by-milestone or A-to-Z end_to_end)
 * via delegated local AI CLIs (harness_runner.mjs), enforcing the Goal's hard budget cap
 * before and after every milestone and honoring capability toggles & free-tier defaults.
 */

import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { loadHarnessProfile, recordSpendEntry } from "./store.mjs";
import { runHeadlessHarness } from "./harness_runner.mjs";
import {
  appendGoalRunLog,
  getGoal,
  updateGoal,
  updateGoalMilestone
} from "./goals.mjs";

const HEADLESS_ORDER = ["claude", "gemini", "codex"];

function pickHarness(override = "") {
  const clean = String(override || "").trim().toLowerCase();
  if (clean && HEADLESS_ORDER.includes(clean)) return clean;
  const profile = loadHarnessProfile();
  if (profile.primary_harness && HEADLESS_ORDER.includes(profile.primary_harness)) {
    return profile.primary_harness;
  }
  const enabled = (profile.enabled_harnesses || []).find(h => HEADLESS_ORDER.includes(h));
  return enabled || HEADLESS_ORDER[0];
}

function sendDesktopNotification(title, message, { enabled = true } = {}) {
  if (!enabled || process.platform !== "darwin") return false;
  try {
    const safeTitle = String(title || "LoopCraft OL").replace(/["\\]/g, " ").slice(0, 80);
    const safeMsg = String(message || "").replace(/["\\]/g, " ").slice(0, 180);
    spawnSync("osascript", ["-e", `display notification "${safeMsg}" with title "${safeTitle}"`], {
      shell: false,
      timeout: 3000
    });
    return true;
  } catch {
    return false;
  }
}

function buildMilestonePrompt(goal, milestone) {
  const caps = goal.approval?.capabilities || {};
  const remaining = goal.budget_cap_usd !== null
    ? `$${Math.max(0, Number(goal.budget_cap_usd) - Number(goal.spent_usd || 0)).toFixed(2)}`
    : "unlimited";

  return [
    `You are executing a LoopCraft OL Goal milestone in '${goal.profile}' profile.`,
    `Goal: ${goal.title} (${goal.id})`,
    `Target: ${goal.target_type}${goal.target_path ? ` (${goal.target_path})` : ""}`,
    `Milestone: ${milestone.title} [${milestone.category}]`,
    milestone.description ? `Details: ${milestone.description}` : "",
    milestone.ticket_id ? `Linked Ticket: ${milestone.ticket_id}` : "",
    `Remaining Budget Cap: ${remaining}`,
    `Free-tier only: ${goal.approval?.free_tier_only !== false ? "YES ($0/mo default — do NOT provision paid services)" : "NO (paid services explicitly authorized)"}`,
    `Permitted capabilities: write_code=${caps.write_code !== false}, run_qa_security=${caps.run_qa_security !== false}, git_push_pr=${Boolean(caps.git_push_pr)}, provision_free_infra=${Boolean(caps.provision_free_infra)}, allow_paid_services=${Boolean(caps.allow_paid_services)}.`,
    "Do NOT ask for raw passwords or API keys. If a cloud CLI login is required (e.g. vercel login, railway login, gh auth login), report the exact command and stop cleanly.",
    "Summarize concrete work completed, verification commands run, and any blockers."
  ].filter(Boolean).join("\n");
}

export function runGoal(goalId, {
  mode = "",
  dryRun = false,
  harness = "",
  runner = runHeadlessHarness,
  maxMilestones = 25,
  notify = true
} = {}) {
  let goal = getGoal(goalId);
  if (!goal) {
    const err = new Error(`Goal '${goalId}' not found.`);
    err.statusCode = 404;
    throw err;
  }

  if (!goal.approval?.profile_confirmed) {
    const err = new Error("Goal must pass the Approval Gate (profile confirmation) before autonomous execution.");
    err.statusCode = 400;
    throw err;
  }

  const effectiveMode = mode === "end_to_end" || mode === "milestone" ? mode : (goal.autonomy_mode || "milestone");
  const chosenHarness = pickHarness(harness);
  const runs = [];
  let stoppedReason = "completed_run";

  // Immediate budget check before starting
  if (goal.budget_cap_usd !== null && Number(goal.spent_usd || 0) >= Number(goal.budget_cap_usd)) {
    goal = appendGoalRunLog(goal.id, {
      milestone_id: "",
      milestone_title: "Budget Guard",
      engine: "budget-guard",
      status: "budget_exceeded",
      cost_usd: 0,
      summary: `Execution halted: spent $${Number(goal.spent_usd || 0).toFixed(2)} reached cap $${Number(goal.budget_cap_usd).toFixed(2)}.`
    });
    sendDesktopNotification("LoopCraft Goal Halted", `${goal.title} reached its $${goal.budget_cap_usd} budget cap.`, { enabled: notify });
    return {
      ok: false,
      stopped_reason: "budget_exceeded",
      mode: effectiveMode,
      runs: [],
      goal
    };
  }

  const pendingMilestones = (goal.milestones || []).filter(m => m.status !== "done");
  if (!pendingMilestones.length) {
    return {
      ok: true,
      stopped_reason: "no_pending_milestones",
      mode: effectiveMode,
      runs: [],
      goal
    };
  }

  const limit = effectiveMode === "end_to_end"
    ? Math.min(pendingMilestones.length, Math.max(1, Number(maxMilestones || 25)))
    : 1;

  if (!dryRun && goal.status === "approved") {
    goal = updateGoal(goal.id, { status: "in_progress" });
  }

  const cwd = goal.target_path && fs.existsSync(goal.target_path) ? goal.target_path : process.cwd();

  for (let i = 0; i < limit; i++) {
    goal = getGoal(goal.id);
    if (goal.budget_cap_usd !== null && Number(goal.spent_usd || 0) >= Number(goal.budget_cap_usd)) {
      stoppedReason = "budget_exceeded";
      goal = appendGoalRunLog(goal.id, {
        milestone_id: "",
        milestone_title: "Budget Guard",
        engine: "budget-guard",
        status: "budget_exceeded",
        cost_usd: 0,
        summary: `Halted before next milestone: spent $${Number(goal.spent_usd || 0).toFixed(2)} reached cap $${Number(goal.budget_cap_usd).toFixed(2)}.`
      });
      sendDesktopNotification("LoopCraft Goal Halted", `${goal.title} hit its $${goal.budget_cap_usd} budget cap.`, { enabled: notify });
      break;
    }

    const ms = pendingMilestones[i];
    const startedAt = new Date().toISOString();

    if (dryRun) {
      const preview = {
        milestone_id: ms.id,
        milestone_title: ms.title,
        engine: `dry-run:${chosenHarness}`,
        status: "dry_run",
        cost_usd: 0,
        summary: `Would run '${ms.title}' [${ms.category}] via ${chosenHarness} in ${cwd}.`,
        started_at: startedAt,
        finished_at: new Date().toISOString()
      };
      runs.push(preview);
      goal = appendGoalRunLog(goal.id, preview);
      stoppedReason = "dry_run";
      continue;
    }

    updateGoalMilestone(goal.id, ms.id, { status: "in_progress" });
    const prompt = buildMilestonePrompt(goal, ms);

    let res;
    try {
      res = runner(chosenHarness, prompt, { cwd, timeoutMs: 180_000 });
    } catch (err) {
      res = { ok: false, stderr: err.message, stdout: "", usage: null };
    }

    const costUsd = Math.max(0, Number(res?.usage?.cost_usd || res?.usage?.total_cost_usd || 0));
    const finishedAt = new Date().toISOString();

    if (costUsd > 0 && goal.enclave) {
      try {
        recordSpendEntry({
          enclave: goal.enclave,
          repoDir: cwd,
          department: "software-house",
          harness: chosenHarness,
          model: res?.usage?.model || "",
          input_tokens: Number(res?.usage?.input_tokens || 0),
          output_tokens: Number(res?.usage?.output_tokens || 0),
          cost_usd: costUsd,
          ticket_id: ms.ticket_id || "",
          note: `Goal ${goal.id} milestone ${ms.id}`
        });
      } catch {
        // Non-fatal telemetry failure
      }
    }

    if (!res?.ok) {
      const errSummary = String(res?.remediation || res?.stderr || "Harness exited non-zero.").trim().slice(0, 500);
      const failEntry = {
        milestone_id: ms.id,
        milestone_title: ms.title,
        engine: `ai:${chosenHarness}`,
        status: "failed",
        cost_usd: costUsd,
        summary: errSummary,
        started_at: startedAt,
        finished_at: finishedAt
      };
      runs.push(failEntry);
      goal = appendGoalRunLog(goal.id, failEntry, { addSpentUsd: costUsd });
      stoppedReason = "milestone_failed";
      break;
    }

    const okSummary = String(res.stdout || "Milestone completed.").trim().slice(0, 500);
    const okEntry = {
      milestone_id: ms.id,
      milestone_title: ms.title,
      engine: `ai:${chosenHarness}`,
      status: "ok",
      cost_usd: costUsd,
      summary: okSummary,
      started_at: startedAt,
      finished_at: finishedAt
    };
    runs.push(okEntry);
    updateGoalMilestone(goal.id, ms.id, { status: "done" });
    goal = appendGoalRunLog(goal.id, okEntry, { addSpentUsd: costUsd });

    if (goal.budget_cap_usd !== null && Number(goal.spent_usd || 0) >= Number(goal.budget_cap_usd)) {
      stoppedReason = "budget_exceeded";
      sendDesktopNotification("LoopCraft Goal Halted", `${goal.title} hit its $${goal.budget_cap_usd} budget cap after '${ms.title}'.`, { enabled: notify });
      break;
    }
  }

  goal = getGoal(goal.id);
  if (goal.status === "completed") {
    stoppedReason = "goal_completed";
    sendDesktopNotification("🎉 LoopCraft Goal Shipped!", `${goal.title} completed all ${goal.milestones_total} milestones.`, { enabled: notify });
  }

  return {
    ok: stoppedReason !== "milestone_failed" && stoppedReason !== "budget_exceeded",
    stopped_reason: stoppedReason,
    mode: effectiveMode,
    runs,
    goal
  };
}
