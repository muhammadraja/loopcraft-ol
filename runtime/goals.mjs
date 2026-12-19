/**
 * LoopCraft OL — Goals Store, Timeline / Pace Engine & Accountability Alerts (Slice 1)
 * Persists all Goals strictly under ~/.loopcraft/user/goals.json (zero repo pollution).
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  assertSafePathSegment,
  canonicalPath,
  getUserHome,
  readJsonSafe,
  writeJson
} from "./store.mjs";

export const GOAL_KINDS = ["mvp", "improvement", "launch", "custom"];
export const GOAL_TARGET_TYPES = ["repo", "directory", "greenfield"];
export const GOAL_STATUSES = ["draft", "discovery", "approved", "in_progress", "paused", "completed", "archived"];
export const GOAL_AUTONOMY_MODES = ["milestone", "end_to_end"];
export const GOAL_PROFILES = ["observer", "governed", "patrol", "autonomous"];
export const MILESTONE_STATUSES = ["pending", "in_progress", "done"];
export const MILESTONE_CATEGORIES = [
  "product",
  "frontend",
  "backend",
  "qa",
  "security",
  "infra",
  "cicd",
  "deploy",
  "docs"
];

const MS_PER_DAY = 86_400_000;

export function getGoalsPath() {
  return path.join(getUserHome(), "goals.json");
}

function slugifyId(raw, prefix = "goal") {
  const base = String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  const rand = crypto.randomBytes(2).toString("hex");
  return `${prefix}-${base || "item"}-${rand}`;
}

function isIsoDate(val) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(val || "").trim());
}

function normalizeDate(val, fallback = "") {
  const s = String(val || "").trim();
  if (!s) return fallback;
  if (isIsoDate(s)) return s;
  const parsed = Date.parse(s);
  if (Number.isNaN(parsed)) return fallback;
  return new Date(parsed).toISOString().slice(0, 10);
}

function normalizeEnum(val, allowed, fallback) {
  const s = String(val || "").trim().toLowerCase();
  return allowed.includes(s) ? s : fallback;
}

function normalizeBudget(val) {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100) / 100;
}

function defaultCapabilities() {
  return {
    scaffold_repo: false,
    write_code: true,
    run_qa_security: true,
    git_push_pr: false,
    provision_free_infra: false,
    allow_paid_services: false
  };
}

function loadRawGoals() {
  const data = readJsonSafe(getGoalsPath(), { version: "1.0", goals: [] });
  return {
    version: "1.0",
    goals: Array.isArray(data?.goals) ? data.goals : []
  };
}

function saveRawGoals(data) {
  writeJson(getGoalsPath(), {
    version: "1.0",
    goals: Array.isArray(data?.goals) ? data.goals : []
  });
}

function normalizeMilestone(input = {}) {
  const nowIso = new Date().toISOString();
  const title = String(input.title || "").trim();
  if (!title) {
    const err = new Error("Milestone title is required.");
    err.statusCode = 400;
    throw err;
  }
  const status = normalizeEnum(input.status, MILESTONE_STATUSES, "pending");
  return {
    id: input.id ? assertSafePathSegment(input.id, "milestone id") : slugifyId(title, "ms"),
    title,
    description: String(input.description || "").trim(),
    category: normalizeEnum(input.category, MILESTONE_CATEGORIES, "product"),
    status,
    due_date: normalizeDate(input.due_date, ""),
    ticket_id: String(input.ticket_id || "").trim(),
    created_at: input.created_at || nowIso,
    completed_at: status === "done" ? (input.completed_at || nowIso) : null
  };
}

export function detectTargetTypeFromPath(targetPath) {
  const cleaned = String(targetPath || "").trim();
  if (!cleaned) return "greenfield";
  const abs = canonicalPath(cleaned);
  if (fs.existsSync(path.join(abs, ".git"))) return "repo";
  return "directory";
}

export function enrichGoal(goal, { now = new Date() } = {}) {
  const milestones = Array.isArray(goal.milestones) ? goal.milestones : [];
  const totalMs = milestones.length;
  const doneMs = milestones.filter(m => m.status === "done").length;
  const inProgressMs = milestones.filter(m => m.status === "in_progress").length;

  let progressPct = 0;
  if (goal.status === "completed") progressPct = 100;
  else if (totalMs > 0) {
    progressPct = Math.round(((doneMs + inProgressMs * 0.35) / totalMs) * 100);
    if (doneMs < totalMs && progressPct >= 100) progressPct = 99;
  }

  const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);
  const startMs = isIsoDate(goal.start_date) ? Date.parse(`${goal.start_date}T00:00:00Z`) : nowMs;
  const targetMs = isIsoDate(goal.target_date) ? Date.parse(`${goal.target_date}T23:59:59Z`) : null;

  let daysRemaining = null;
  let elapsedPct = 0;
  if (targetMs !== null && Number.isFinite(targetMs)) {
    daysRemaining = Math.ceil((targetMs - nowMs) / MS_PER_DAY);
    const totalSpan = Math.max(MS_PER_DAY, targetMs - startMs);
    elapsedPct = Math.max(0, Math.min(100, Math.round(((nowMs - startMs) / totalSpan) * 100)));
  }

  const activeLifecycle = goal.status !== "completed" && goal.status !== "archived";
  const lastActMs = Date.parse(goal.last_activity_at || goal.updated_at || goal.created_at || "") || nowMs;
  const daysSinceActivity = Math.max(0, Math.floor((nowMs - lastActMs) / MS_PER_DAY));
  const staleThreshold = Math.max(1, Number(goal.stale_after_days || 7));

  const isOverdue = Boolean(activeLifecycle && daysRemaining !== null && daysRemaining < 0);
  const isStalled = Boolean(activeLifecycle && goal.status !== "paused" && daysSinceActivity >= staleThreshold);
  const isAtRisk = Boolean(activeLifecycle && targetMs !== null && !isOverdue && elapsedPct - progressPct >= 20);

  let paceStatus = "on_track";
  if (goal.status === "completed") paceStatus = "completed";
  else if (goal.status === "archived") paceStatus = "archived";
  else if (goal.status === "paused") paceStatus = "paused";
  else if (isOverdue) paceStatus = "overdue";
  else if (isStalled) paceStatus = "stalled";
  else if (isAtRisk) paceStatus = "at_risk";

  const budgetCap = normalizeBudget(goal.budget_cap_usd);
  const spentUsd = Math.max(0, Math.round(Number(goal.spent_usd || 0) * 100) / 100);
  const budgetPct = budgetCap !== null && budgetCap > 0
    ? Math.min(100, Math.round((spentUsd / budgetCap) * 100))
    : (budgetCap === 0 && spentUsd > 0 ? 100 : 0);
  const budgetExceeded = budgetCap !== null && spentUsd >= budgetCap && budgetCap >= 0;

  const celebratedMilestones = Array.isArray(goal.celebrated_milestones) ? goal.celebrated_milestones : [];
  const pendingCelebrationMilestones = milestones
    .filter(m => m.status === "done" && !celebratedMilestones.includes(m.id))
    .map(m => m.id);

  return {
    ...goal,
    milestones,
    progress_pct: progressPct,
    milestones_done: doneMs,
    milestones_in_progress: inProgressMs,
    milestones_total: totalMs,
    days_remaining: daysRemaining,
    elapsed_pct: elapsedPct,
    days_since_activity: daysSinceActivity,
    is_overdue: isOverdue,
    is_stalled: isStalled,
    is_at_risk: isAtRisk,
    pace_status: paceStatus,
    budget_cap_usd: budgetCap,
    spent_usd: spentUsd,
    budget_pct: budgetPct,
    budget_exceeded: budgetExceeded,
    needs_celebration: Boolean(goal.status === "completed" && !goal.celebrated_at),
    pending_celebration_milestones: pendingCelebrationMilestones
  };
}

export function listGoals({ enclave = "", status = "", now = new Date() } = {}) {
  const data = loadRawGoals();
  const filterEnc = String(enclave || "").trim();
  const filterStatus = String(status || "").trim().toLowerCase();

  return data.goals
    .filter(g => (!filterEnc || g.enclave === filterEnc || !g.enclave))
    .filter(g => (!filterStatus || g.status === filterStatus))
    .map(g => enrichGoal(g, { now }))
    .sort((a, b) => {
      const rank = s => ({ overdue: 0, stalled: 1, at_risk: 2, on_track: 3, paused: 4, completed: 5, archived: 6 }[s] ?? 9);
      const rDiff = rank(a.pace_status) - rank(b.pace_status);
      if (rDiff !== 0) return rDiff;
      return String(a.target_date || "9999-99-99").localeCompare(String(b.target_date || "9999-99-99"));
    });
}

export function getGoal(goalId, { now = new Date() } = {}) {
  const safeId = assertSafePathSegment(goalId, "goal id");
  const data = loadRawGoals();
  const found = data.goals.find(g => g.id === safeId);
  if (!found) return null;
  return enrichGoal(found, { now });
}

export function computeGoalsSummary(goals = []) {
  const list = Array.isArray(goals) ? goals : [];
  const active = list.filter(g => g.status !== "completed" && g.status !== "archived");
  const completed = list.filter(g => g.status === "completed");
  const overdue = list.filter(g => g.is_overdue);
  const stalled = list.filter(g => g.is_stalled);
  const atRisk = list.filter(g => g.is_at_risk);
  const budgetExceeded = list.filter(g => g.budget_exceeded && g.status !== "completed" && g.status !== "archived");

  const avgProgress = active.length > 0
    ? Math.round(active.reduce((acc, g) => acc + Number(g.progress_pct || 0), 0) / active.length)
    : (completed.length > 0 ? 100 : 0);

  const alerts = [];
  for (const g of overdue) {
    alerts.push({
      goal_id: g.id,
      title: g.title,
      severity: "danger",
      kind: "overdue",
      message: `${Math.abs(g.days_remaining)}d overdue (${g.progress_pct}% done)`
    });
  }
  for (const g of budgetExceeded) {
    alerts.push({
      goal_id: g.id,
      title: g.title,
      severity: "danger",
      kind: "budget",
      message: `Budget cap reached ($${g.spent_usd.toFixed(2)} / $${g.budget_cap_usd.toFixed(2)})`
    });
  }
  for (const g of stalled) {
    if (g.is_overdue) continue;
    alerts.push({
      goal_id: g.id,
      title: g.title,
      severity: "warn",
      kind: "stalled",
      message: `Untouched for ${g.days_since_activity}d — check in or run next milestone`
    });
  }
  for (const g of atRisk) {
    if (g.is_overdue || g.is_stalled) continue;
    alerts.push({
      goal_id: g.id,
      title: g.title,
      severity: "warn",
      kind: "at_risk",
      message: `Behind pace (${g.progress_pct}% done vs ${g.elapsed_pct}% time elapsed)`
    });
  }

  return {
    total: list.length,
    active: active.length,
    completed: completed.length,
    overdue: overdue.length,
    stalled: stalled.length,
    at_risk: atRisk.length,
    budget_exceeded: budgetExceeded.length,
    avg_progress_pct: avgProgress,
    alerts
  };
}

export function createGoal(input = {}) {
  const title = String(input.title || "").trim();
  if (!title) {
    const err = new Error("Goal title is required.");
    err.statusCode = 400;
    throw err;
  }

  const nowIso = new Date().toISOString();
  const today = nowIso.slice(0, 10);
  const targetPath = String(input.target_path || "").trim();
  const inferredType = targetPath ? detectTargetTypeFromPath(targetPath) : "greenfield";
  const targetType = normalizeEnum(input.target_type, GOAL_TARGET_TYPES, inferredType);
  const enclave = String(input.enclave || "").trim();
  if (enclave) assertSafePathSegment(enclave, "enclave name");

  const milestones = Array.isArray(input.milestones)
    ? input.milestones.filter(Boolean).map(m => normalizeMilestone(typeof m === "string" ? { title: m } : m))
    : [];

  const goal = {
    id: input.id ? assertSafePathSegment(input.id, "goal id") : slugifyId(title, "goal"),
    title,
    summary: String(input.summary || "").trim(),
    kind: normalizeEnum(input.kind, GOAL_KINDS, "mvp"),
    target_type: targetType,
    target_path: targetType === "greenfield" && !targetPath ? "" : canonicalPath(targetPath),
    enclave,
    status: normalizeEnum(input.status, GOAL_STATUSES, "draft"),
    start_date: normalizeDate(input.start_date, today),
    target_date: normalizeDate(input.target_date, ""),
    autonomy_mode: normalizeEnum(input.autonomy_mode, GOAL_AUTONOMY_MODES, "milestone"),
    profile: normalizeEnum(input.profile, GOAL_PROFILES, "governed"),
    budget_cap_usd: normalizeBudget(input.budget_cap_usd),
    spent_usd: Math.max(0, Math.round(Number(input.spent_usd || 0) * 100) / 100),
    stale_after_days: Math.max(1, Math.min(90, Number(input.stale_after_days || 7) || 7)),
    last_activity_at: input.last_activity_at || nowIso,
    created_at: nowIso,
    updated_at: nowIso,
    completed_at: null,
    celebrated_at: null,
    celebrated_milestones: [],
    milestones,
    discovery: {
      verdict: null,
      questions: [],
      research_notes: "",
      roadmap_summary: "",
      ...(input.discovery && typeof input.discovery === "object" ? input.discovery : {})
    },
    approval: {
      approved_at: null,
      profile_confirmed: false,
      free_tier_only: true,
      capabilities: {
        ...defaultCapabilities(),
        ...(input.approval?.capabilities && typeof input.approval.capabilities === "object" ? input.approval.capabilities : {})
      }
    }
  };

  if (goal.status === "completed") {
    goal.completed_at = nowIso;
  }

  const data = loadRawGoals();
  if (data.goals.some(g => g.id === goal.id)) {
    const err = new Error(`Goal '${goal.id}' already exists.`);
    err.statusCode = 409;
    throw err;
  }
  data.goals.push(goal);
  saveRawGoals(data);
  return enrichGoal(goal);
}

export function updateGoal(goalId, patch = {}) {
  const safeId = assertSafePathSegment(goalId, "goal id");
  const data = loadRawGoals();
  const idx = data.goals.findIndex(g => g.id === safeId);
  if (idx === -1) {
    const err = new Error(`Goal '${safeId}' not found.`);
    err.statusCode = 404;
    throw err;
  }

  const cur = data.goals[idx];
  const nowIso = new Date().toISOString();
  const next = { ...cur };

  if (patch.title !== undefined) {
    const t = String(patch.title || "").trim();
    if (!t) {
      const err = new Error("Goal title cannot be empty.");
      err.statusCode = 400;
      throw err;
    }
    next.title = t;
  }
  if (patch.summary !== undefined) next.summary = String(patch.summary || "").trim();
  if (patch.kind !== undefined) next.kind = normalizeEnum(patch.kind, GOAL_KINDS, cur.kind);
  if (patch.target_type !== undefined) next.target_type = normalizeEnum(patch.target_type, GOAL_TARGET_TYPES, cur.target_type);
  if (patch.target_path !== undefined) {
    const rawP = String(patch.target_path || "").trim();
    next.target_path = rawP ? canonicalPath(rawP) : "";
  }
  if (patch.enclave !== undefined) {
    const enc = String(patch.enclave || "").trim();
    next.enclave = enc ? assertSafePathSegment(enc, "enclave name") : "";
  }
  if (patch.status !== undefined) {
    const nextStatus = normalizeEnum(patch.status, GOAL_STATUSES, cur.status);
    next.status = nextStatus;
    if (nextStatus === "completed" && cur.status !== "completed") {
      next.completed_at = nowIso;
    } else if (nextStatus !== "completed") {
      next.completed_at = null;
      next.celebrated_at = null;
    }
  }
  if (patch.start_date !== undefined) next.start_date = normalizeDate(patch.start_date, cur.start_date);
  if (patch.target_date !== undefined) next.target_date = normalizeDate(patch.target_date, "");
  if (patch.autonomy_mode !== undefined) next.autonomy_mode = normalizeEnum(patch.autonomy_mode, GOAL_AUTONOMY_MODES, cur.autonomy_mode);
  if (patch.profile !== undefined) next.profile = normalizeEnum(patch.profile, GOAL_PROFILES, cur.profile);
  if (patch.budget_cap_usd !== undefined) next.budget_cap_usd = normalizeBudget(patch.budget_cap_usd);
  if (patch.spent_usd !== undefined) next.spent_usd = Math.max(0, Math.round(Number(patch.spent_usd || 0) * 100) / 100);
  if (patch.stale_after_days !== undefined) next.stale_after_days = Math.max(1, Math.min(90, Number(patch.stale_after_days || 7) || 7));

  next.updated_at = nowIso;
  if (patch.touch_activity !== false) {
    next.last_activity_at = patch.last_activity_at || nowIso;
  }

  data.goals[idx] = next;
  saveRawGoals(data);
  return enrichGoal(next);
}

export function deleteGoal(goalId) {
  const safeId = assertSafePathSegment(goalId, "goal id");
  const data = loadRawGoals();
  const idx = data.goals.findIndex(g => g.id === safeId);
  if (idx === -1) {
    const err = new Error(`Goal '${safeId}' not found.`);
    err.statusCode = 404;
    throw err;
  }
  const [removed] = data.goals.splice(idx, 1);
  saveRawGoals(data);
  return removed;
}

export function addGoalMilestone(goalId, input = {}) {
  const safeId = assertSafePathSegment(goalId, "goal id");
  const data = loadRawGoals();
  const idx = data.goals.findIndex(g => g.id === safeId);
  if (idx === -1) {
    const err = new Error(`Goal '${safeId}' not found.`);
    err.statusCode = 404;
    throw err;
  }

  const ms = normalizeMilestone(input);
  const nowIso = new Date().toISOString();
  const cur = data.goals[idx];
  const milestones = [...(Array.isArray(cur.milestones) ? cur.milestones : []), ms];
  const next = {
    ...cur,
    milestones,
    updated_at: nowIso,
    last_activity_at: nowIso
  };
  data.goals[idx] = next;
  saveRawGoals(data);
  return { goal: enrichGoal(next), milestone: ms };
}

export function updateGoalMilestone(goalId, milestoneId, patch = {}) {
  const safeGoalId = assertSafePathSegment(goalId, "goal id");
  const safeMsId = assertSafePathSegment(milestoneId, "milestone id");
  const data = loadRawGoals();
  const idx = data.goals.findIndex(g => g.id === safeGoalId);
  if (idx === -1) {
    const err = new Error(`Goal '${safeGoalId}' not found.`);
    err.statusCode = 404;
    throw err;
  }

  const cur = data.goals[idx];
  const milestones = Array.isArray(cur.milestones) ? [...cur.milestones] : [];
  const mIdx = milestones.findIndex(m => m.id === safeMsId);
  if (mIdx === -1) {
    const err = new Error(`Milestone '${safeMsId}' not found on goal '${safeGoalId}'.`);
    err.statusCode = 404;
    throw err;
  }

  const nowIso = new Date().toISOString();
  const mCur = milestones[mIdx];
  const mNext = { ...mCur };
  if (patch.title !== undefined) {
    const t = String(patch.title || "").trim();
    if (!t) {
      const err = new Error("Milestone title cannot be empty.");
      err.statusCode = 400;
      throw err;
    }
    mNext.title = t;
  }
  if (patch.description !== undefined) mNext.description = String(patch.description || "").trim();
  if (patch.category !== undefined) mNext.category = normalizeEnum(patch.category, MILESTONE_CATEGORIES, mCur.category);
  if (patch.due_date !== undefined) mNext.due_date = normalizeDate(patch.due_date, "");
  if (patch.ticket_id !== undefined) mNext.ticket_id = String(patch.ticket_id || "").trim();
  if (patch.status !== undefined) {
    const nextMsStatus = normalizeEnum(patch.status, MILESTONE_STATUSES, mCur.status);
    mNext.status = nextMsStatus;
    mNext.completed_at = nextMsStatus === "done" ? (mCur.completed_at || nowIso) : null;
  }
  milestones[mIdx] = mNext;

  const next = {
    ...cur,
    milestones,
    updated_at: nowIso,
    last_activity_at: nowIso
  };

  // Auto-complete goal if all milestones are done and goal wasn't archived/paused
  const allDone = milestones.length > 0 && milestones.every(m => m.status === "done");
  if (allDone && next.status !== "archived" && next.status !== "paused") {
    next.status = "completed";
    if (!next.completed_at) next.completed_at = nowIso;
  } else if (!allDone && next.status === "completed") {
    next.status = "in_progress";
    next.completed_at = null;
    next.celebrated_at = null;
  } else if (mNext.status === "in_progress" && (next.status === "draft" || next.status === "approved")) {
    next.status = "in_progress";
  }

  data.goals[idx] = next;
  saveRawGoals(data);
  return { goal: enrichGoal(next), milestone: mNext };
}

export function deleteGoalMilestone(goalId, milestoneId) {
  const safeGoalId = assertSafePathSegment(goalId, "goal id");
  const safeMsId = assertSafePathSegment(milestoneId, "milestone id");
  const data = loadRawGoals();
  const idx = data.goals.findIndex(g => g.id === safeGoalId);
  if (idx === -1) {
    const err = new Error(`Goal '${safeGoalId}' not found.`);
    err.statusCode = 404;
    throw err;
  }
  const cur = data.goals[idx];
  const milestones = Array.isArray(cur.milestones) ? [...cur.milestones] : [];
  const mIdx = milestones.findIndex(m => m.id === safeMsId);
  if (mIdx === -1) {
    const err = new Error(`Milestone '${safeMsId}' not found on goal '${safeGoalId}'.`);
    err.statusCode = 404;
    throw err;
  }
  const [removed] = milestones.splice(mIdx, 1);
  const nowIso = new Date().toISOString();
  const next = {
    ...cur,
    milestones,
    updated_at: nowIso,
    last_activity_at: nowIso
  };
  data.goals[idx] = next;
  saveRawGoals(data);
  return { goal: enrichGoal(next), removed };
}

export function markGoalCelebrated(goalId, { milestoneIds = [] } = {}) {
  const safeId = assertSafePathSegment(goalId, "goal id");
  const data = loadRawGoals();
  const idx = data.goals.findIndex(g => g.id === safeId);
  if (idx === -1) {
    const err = new Error(`Goal '${safeId}' not found.`);
    err.statusCode = 404;
    throw err;
  }
  const cur = data.goals[idx];
  const nowIso = new Date().toISOString();
  const existingMs = new Set(Array.isArray(cur.celebrated_milestones) ? cur.celebrated_milestones : []);
  for (const mid of milestoneIds) {
    if (mid) existingMs.add(String(mid));
  }
  const next = {
    ...cur,
    celebrated_milestones: [...existingMs],
    celebrated_at: cur.status === "completed" ? (cur.celebrated_at || nowIso) : cur.celebrated_at
  };
  data.goals[idx] = next;
  saveRawGoals(data);
  return enrichGoal(next);
}

export function saveGoalDiscovery(goalId, discoveryPatch = {}, { nextStatus } = {}) {
  const safeId = assertSafePathSegment(goalId, "goal id");
  const data = loadRawGoals();
  const idx = data.goals.findIndex(g => g.id === safeId);
  if (idx === -1) {
    const err = new Error(`Goal '${safeId}' not found.`);
    err.statusCode = 404;
    throw err;
  }
  const cur = data.goals[idx];
  const nowIso = new Date().toISOString();
  const prevDisc = cur.discovery && typeof cur.discovery === "object" ? cur.discovery : {};
  const next = {
    ...cur,
    status: nextStatus
      ? normalizeEnum(nextStatus, GOAL_STATUSES, cur.status)
      : (cur.status === "draft" ? "discovery" : cur.status),
    discovery: {
      ...prevDisc,
      ...discoveryPatch,
      analyzed_at: nowIso
    },
    updated_at: nowIso,
    last_activity_at: nowIso
  };
  data.goals[idx] = next;
  saveRawGoals(data);
  return enrichGoal(next);
}

export function saveGoalApproval(goalId, approvalPatch = {}, goalPatch = {}) {
  const safeId = assertSafePathSegment(goalId, "goal id");
  const data = loadRawGoals();
  const idx = data.goals.findIndex(g => g.id === safeId);
  if (idx === -1) {
    const err = new Error(`Goal '${safeId}' not found.`);
    err.statusCode = 404;
    throw err;
  }
  const cur = data.goals[idx];
  const nowIso = new Date().toISOString();
  const prevApp = cur.approval && typeof cur.approval === "object" ? cur.approval : {};
  const next = {
    ...cur,
    ...(goalPatch.target_path !== undefined ? { target_path: goalPatch.target_path ? canonicalPath(goalPatch.target_path) : "" } : {}),
    ...(goalPatch.target_type !== undefined ? { target_type: normalizeEnum(goalPatch.target_type, GOAL_TARGET_TYPES, cur.target_type) } : {}),
    ...(goalPatch.enclave !== undefined ? { enclave: goalPatch.enclave ? assertSafePathSegment(goalPatch.enclave, "enclave name") : "" } : {}),
    ...(goalPatch.profile !== undefined ? { profile: normalizeEnum(goalPatch.profile, GOAL_PROFILES, cur.profile) } : {}),
    ...(goalPatch.autonomy_mode !== undefined ? { autonomy_mode: normalizeEnum(goalPatch.autonomy_mode, GOAL_AUTONOMY_MODES, cur.autonomy_mode) } : {}),
    ...(goalPatch.budget_cap_usd !== undefined ? { budget_cap_usd: normalizeBudget(goalPatch.budget_cap_usd) } : {}),
    status: goalPatch.status ? normalizeEnum(goalPatch.status, GOAL_STATUSES, "approved") : "approved",
    approval: {
      ...prevApp,
      ...approvalPatch,
      capabilities: {
        ...defaultCapabilities(),
        ...(prevApp.capabilities && typeof prevApp.capabilities === "object" ? prevApp.capabilities : {}),
        ...(approvalPatch.capabilities && typeof approvalPatch.capabilities === "object" ? approvalPatch.capabilities : {})
      },
      approved_at: approvalPatch.approved_at || nowIso
    },
    updated_at: nowIso,
    last_activity_at: nowIso
  };
  data.goals[idx] = next;
  saveRawGoals(data);
  return enrichGoal(next);
}

export function appendGoalRunLog(goalId, runEntry = {}, { addSpentUsd = 0 } = {}) {
  const safeId = assertSafePathSegment(goalId, "goal id");
  const data = loadRawGoals();
  const idx = data.goals.findIndex(g => g.id === safeId);
  if (idx === -1) {
    const err = new Error(`Goal '${safeId}' not found.`);
    err.statusCode = 404;
    throw err;
  }
  const cur = data.goals[idx];
  const nowIso = new Date().toISOString();
  const prevHistory = Array.isArray(cur.run_history) ? cur.run_history : [];
  const nextHistory = [
    {
      id: runEntry.id || slugifyId(runEntry.milestone_id || "run", "run"),
      milestone_id: String(runEntry.milestone_id || ""),
      milestone_title: String(runEntry.milestone_title || ""),
      engine: String(runEntry.engine || "local"),
      status: String(runEntry.status || "ok"),
      cost_usd: Math.max(0, Math.round(Number(runEntry.cost_usd || 0) * 10000) / 10000),
      summary: String(runEntry.summary || "").slice(0, 600),
      started_at: runEntry.started_at || nowIso,
      finished_at: runEntry.finished_at || nowIso
    },
    ...prevHistory
  ].slice(0, 40);

  const delta = Math.max(0, Number(addSpentUsd || 0));
  const nextSpent = Math.round((Number(cur.spent_usd || 0) + delta) * 100) / 100;
  const next = {
    ...cur,
    spent_usd: nextSpent,
    run_history: nextHistory,
    updated_at: nowIso,
    last_activity_at: nowIso
  };
  data.goals[idx] = next;
  saveRawGoals(data);
  return enrichGoal(next);
}
