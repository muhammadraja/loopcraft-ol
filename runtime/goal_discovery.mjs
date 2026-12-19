/**
 * LoopCraft OL — AI Goal Discovery Studio (Slice 2)
 * Business-consultant qualifying Q&A, viability Go/Pivot/No-Go synthesis,
 * technical decomposition, and roadmap -> Kanban ticket generation.
 * Uses delegated local AI CLIs (harness_runner.mjs, 0 stored keys) with a
 * rich, deterministic context-aware fallback for offline/test runs.
 */

import fs from "node:fs";
import {
  createTicket,
  loadHarnessProfile,
  scanStackSignals
} from "./store.mjs";
import { runHeadlessHarness } from "./harness_runner.mjs";
import {
  MILESTONE_CATEGORIES,
  addGoalMilestone,
  getGoal,
  saveGoalDiscovery
} from "./goals.mjs";

const VALID_VERDICTS = new Set(["go", "pivot", "no_go"]);
const HEADLESS_ORDER = ["claude", "gemini", "codex"];

function inspectGoalSignals(goal) {
  const p = String(goal?.target_path || "").trim();
  if (!p || !fs.existsSync(p)) return [];
  try {
    const scan = scanStackSignals(p);
    return Array.isArray(scan?.signals) ? scan.signals : [];
  } catch {
    return [];
  }
}

export function buildDiscoveryQuestions(goal, { repoSignals } = {}) {
  const signals = Array.isArray(repoSignals) ? repoSignals : inspectGoalSignals(goal);
  const isCommercial = goal.kind === "launch" || /commercial|monetiz|monetis|saas|sell|revenue|pricing|customer/i.test(`${goal.title} ${goal.summary}`);
  const isGreenfield = goal.target_type === "greenfield";
  const hasStack = signals.length > 0;

  const questions = [
    {
      id: "intent_user",
      label: "Who is the exact user, and what painful problem does this solve?",
      placeholder: "e.g. Solo teachers spending 3 hrs/week grading manually who will pay £19/mo for instant feedback.",
      category: "intent"
    },
    {
      id: "market_edge",
      label: isCommercial
        ? "Who are the top 2–3 competitors/alternatives today, and why would someone switch or pay for yours?"
        : "What existing tools or frameworks already solve part of this, and what gap are you targeting?",
      placeholder: "e.g. Existing tools are slow/enterprise-only; ours runs locally in 10 seconds with zero setup.",
      category: "market"
    },
    {
      id: "success_metric",
      label: isCommercial
        ? "What proves this Goal succeeded by your target date (revenue, signups, pilot users, or shipped MVP)?"
        : "What measurable outcome or outside judge proves this Goal is done (benchmark, users, stars, live URL)?",
      placeholder: "e.g. 5 paying pilot users OR live free-tier deploy + passing E2E/security checks.",
      category: "metrics"
    },
    {
      id: "mvp_cutline",
      label: "What is strictly inside v1 (must-ship), and what are you explicitly cutting for later?",
      placeholder: "e.g. In: auth, core workflow, Stripe checkout. Out: mobile app, SSO, team workspaces.",
      category: "scope"
    },
    {
      id: "constraints_risk",
      label: isGreenfield
        ? "Any hard constraints (tech stack, free-tier-only hosting, compliance, or weekly hours)?"
        : `Looking at ${hasStack ? `the detected stack (${signals.join(", ")})` : "your existing project"}, what is blocking it from shipping today?`,
      placeholder: "e.g. Must run on $0/mo free tiers, GDPR basics, 5 hrs/week available.",
      category: "constraints"
    }
  ];

  return { signals, questions };
}

function addDaysIso(baseDateStr, offsetDays) {
  const baseMs = /^\d{4}-\d{2}-\d{2}$/.test(String(baseDateStr || ""))
    ? Date.parse(`${baseDateStr}T00:00:00Z`)
    : Date.now();
  return new Date(baseMs + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

function buildDueDate(startDate, targetDate, index, total) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(targetDate || ""))) return "";
  const startMs = /^\d{4}-\d{2}-\d{2}$/.test(String(startDate || ""))
    ? Date.parse(`${startDate}T00:00:00Z`)
    : Date.now();
  const targetMs = Date.parse(`${targetDate}T00:00:00Z`);
  if (targetMs <= startMs) return targetDate;
  const fraction = (index + 1) / Math.max(1, total);
  const dueMs = Math.round(startMs + (targetMs - startMs) * fraction);
  return new Date(dueMs).toISOString().slice(0, 10);
}

function extractAnswer(answers, id) {
  if (!answers || typeof answers !== "object") return "";
  if (Array.isArray(answers)) {
    const found = answers.find(a => a && a.id === id);
    return String(found?.answer || "").trim();
  }
  return String(answers[id] || "").trim();
}

function synthesizeOfflineAnalysis({ goal, answers, signals }) {
  const intent = extractAnswer(answers, "intent_user");
  const market = extractAnswer(answers, "market_edge");
  const metric = extractAnswer(answers, "success_metric");
  const cutline = extractAnswer(answers, "mvp_cutline");
  const constraints = extractAnswer(answers, "constraints_risk");

  const combinedLen = [intent, market, metric, cutline, constraints].filter(Boolean).length;
  const isCommercial = goal.kind === "launch" || /commercial|monetiz|monetis|saas|pricing|revenue|sell/i.test(`${goal.title} ${goal.summary}`);
  const isNoGoHint = /\b(no users|nobody wants|duplicate|saturated|not viable|cancel|no budget)\b/i.test(`${intent} ${market} ${constraints}`);
  const isPivotHint = combinedLen < 2 || (!market && isCommercial) || /\b(unsure|maybe|too broad|everything|no idea)\b/i.test(`${market} ${cutline}`);

  let verdict = "go";
  let confidence = 62 + Math.min(28, combinedLen * 6);
  if (isNoGoHint) {
    verdict = "no_go";
    confidence = 78;
  } else if (isPivotHint) {
    verdict = "pivot";
    confidence = 58;
  }

  const stackLabel = signals.length ? signals.join(", ") : (goal.target_type === "greenfield" ? "greenfield (stack TBD)" : "unscanned local directory");
  const budgetNote = goal.budget_cap_usd !== null
    ? `Hard budget cap set at $${Number(goal.budget_cap_usd).toFixed(2)}.`
    : "No hard budget cap set yet — recommend setting one before autonomous execution.";

  const verdictRationale = verdict === "go"
    ? `Viable to execute as a focused ${goal.kind.toUpperCase()} on ${stackLabel}. Problem statement, cut-line, and target outcome are concrete enough to decompose into shippable milestones. ${budgetNote}`
    : (verdict === "pivot"
        ? `Tighten positioning and MVP scope before committing autonomous build cycles. ${combinedLen < 2 ? "Only minimal discovery answers were provided — clarify target user, differentiation, and measurable pass criteria first." : "Market differentiation or MVP cut-line looks broad; narrow to a single verifiable wedge."}`
        : "Discovery signals indicate low viability or insufficient demand as currently framed. Pause execution and validate demand before spending engineering or cloud budget.");

  const marketNotes = market
    ? `Differentiation angle: ${market}. Validate against 2–3 direct competitors' pricing, onboarding speed, and free-tier limits before finalizing launch messaging.`
    : "No competitive positioning captured yet. Run a quick competitive audit (pricing, core workflow, weakest review themes) to lock a sharp wedge.";

  const risks = [];
  if (goal.target_type === "repo") risks.push("Scope creep inside existing repo — isolate changes behind worktrees and brownfield security ratchets.");
  if (goal.target_type === "greenfield") risks.push("Greenfield over-engineering — start with a walking skeleton and deploy early on $0/mo free-tier infrastructure.");
  if (!metric) risks.push("Missing quantitative success metric — risks endless polishing without a clear shipped definition.");
  if (goal.budget_cap_usd === null) risks.push("Uncapped dev budget — add a USD hard stop before approving end-to-end autonomous runs.");
  if (isCommercial) risks.push("Distribution risk — shipping code alone won't commercialise it; pair engineering milestones with landing page, pricing, and first-user outreach.");

  const mvpScope = [
    cutline ? `Must-ship cutline: ${cutline}` : `Single core end-to-end workflow delivering value for "${goal.title}"`,
    isCommercial ? "Landing page + clear pricing CTA + minimal onboarding flow" : "Working CLI / API / UI core with clean README and usage example",
    "Automated tests, 4/4 OSS security checks (gitleaks/opengrep/trivy/osv), and offline Proof Bundle",
    "Free-tier ($0/mo) CI/CD + staging/production deployment checklist"
  ];

  const hasFrontend = signals.some(s => ["react", "nextjs", "vue", "svelte", "frontend", "tailwind"].includes(s.toLowerCase()));
  const hasBackend = signals.some(s => ["django", "python", "node", "express", "postgres", "prisma", "go"].includes(s.toLowerCase()));

  const rawMilestones = [
    {
      title: isCommercial ? "Lock ICP, pricing wedge & MVP spec" : "Lock technical spec & MVP cut-line",
      description: intent ? `Grounded in user problem: ${intent}` : "Define user problem, acceptance criteria, and non-goals.",
      category: "product"
    }
  ];

  if (goal.target_type === "greenfield") {
    rawMilestones.push({
      title: "Scaffold repo, CI baseline & Enclave binding",
      description: "Initialize git repository, test runner, .gitignore, and LoopCraft enclave.",
      category: "cicd"
    });
  }

  if (hasBackend || goal.target_type === "greenfield") {
    rawMilestones.push({
      title: "Implement core backend / API & data model",
      description: `Build core domain logic (${stackLabel}) with validation and error handling.`,
      category: "backend"
    });
  }

  if (hasFrontend || isCommercial || goal.target_type === "greenfield") {
    rawMilestones.push({
      title: isCommercial ? "Build landing page, onboarding & core UI" : "Implement core UI & user workflows",
      description: "Ship responsive, accessible primary flow with empty/error states.",
      category: "frontend"
    });
  }

  rawMilestones.push(
    {
      title: "Run QA test suite & defensive security audit",
      description: "Verify unit/integration/E2E coverage plus gitleaks/opengrep/trivy/osv checks.",
      category: "security"
    },
    {
      title: "Configure CI/CD & $0/mo free-tier infrastructure",
      description: "Prepare IaC / deploy plan via deploy_advisor preferring free-tier hosting.",
      category: "infra"
    },
    {
      title: isCommercial ? "Deploy live MVP & publish launch Proof Bundle" : "Deploy release & verify live smoke tests",
      description: metric ? `Verify against success metric: ${metric}` : "Confirm live endpoint health, rollback plan, and Proof Bundle.",
      category: "deploy"
    }
  );

  const suggestedMilestones = rawMilestones.map((m, i) => ({
    ...m,
    due_date: buildDueDate(goal.start_date, goal.target_date, i, rawMilestones.length)
  }));

  const roadmapSummary = `Phased ${suggestedMilestones.length}-milestone plan (${goal.start_date || "today"} → ${goal.target_date || "TBD"}) moving from discovery sign-off → core build → QA/security ratchet → $0/mo free-tier deployment → launch verification.`;

  return {
    engine: "local-advisor",
    verdict,
    confidence,
    verdict_rationale: verdictRationale,
    market_and_competition: marketNotes,
    risks,
    recommended_mvp_scope: mvpScope,
    roadmap_summary: roadmapSummary,
    suggested_milestones: suggestedMilestones
  };
}

function tryParseJsonObject(text) {
  const raw = String(text || "").trim();
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

function pickHeadlessHarness() {
  const profile = loadHarnessProfile();
  if (profile.primary_harness && HEADLESS_ORDER.includes(profile.primary_harness)) {
    return profile.primary_harness;
  }
  const enabled = (profile.enabled_harnesses || []).find(h => HEADLESS_ORDER.includes(h));
  return enabled || HEADLESS_ORDER[0];
}

function normalizeAnalysisPayload(parsed, goal, fallback) {
  if (!parsed || typeof parsed !== "object") return fallback;
  const verdictRaw = String(parsed.verdict || "").trim().toLowerCase();
  const verdict = VALID_VERDICTS.has(verdictRaw) ? verdictRaw : fallback.verdict;
  const confidenceNum = Number(parsed.confidence);
  const confidence = Number.isFinite(confidenceNum)
    ? Math.max(0, Math.min(100, Math.round(confidenceNum)))
    : fallback.confidence;

  const rawMs = Array.isArray(parsed.suggested_milestones) ? parsed.suggested_milestones : [];
  const suggestedMilestones = rawMs
    .filter(m => m && String(m.title || "").trim())
    .slice(0, 12)
    .map((m, i, arr) => ({
      title: String(m.title).trim().slice(0, 120),
      description: String(m.description || "").trim().slice(0, 400),
      category: MILESTONE_CATEGORIES.includes(String(m.category || "").toLowerCase())
        ? String(m.category).toLowerCase()
        : "product",
      due_date: /^\d{4}-\d{2}-\d{2}$/.test(String(m.due_date || ""))
        ? String(m.due_date)
        : buildDueDate(goal.start_date, goal.target_date, i, arr.length)
    }));

  return {
    engine: fallback.engine,
    verdict,
    confidence,
    verdict_rationale: String(parsed.verdict_rationale || fallback.verdict_rationale).trim(),
    market_and_competition: String(parsed.market_and_competition || fallback.market_and_competition).trim(),
    risks: Array.isArray(parsed.risks) && parsed.risks.length
      ? parsed.risks.map(x => String(x || "").trim()).filter(Boolean).slice(0, 8)
      : fallback.risks,
    recommended_mvp_scope: Array.isArray(parsed.recommended_mvp_scope) && parsed.recommended_mvp_scope.length
      ? parsed.recommended_mvp_scope.map(x => String(x || "").trim()).filter(Boolean).slice(0, 8)
      : fallback.recommended_mvp_scope,
    roadmap_summary: String(parsed.roadmap_summary || fallback.roadmap_summary).trim(),
    suggested_milestones: suggestedMilestones.length ? suggestedMilestones : fallback.suggested_milestones
  };
}

export function runGoalDiscovery(goalId, { answers = {}, useAi = true, runner = runHeadlessHarness } = {}) {
  const goal = getGoal(goalId);
  if (!goal) {
    const err = new Error(`Goal '${goalId}' not found.`);
    err.statusCode = 404;
    throw err;
  }

  const { signals, questions } = buildDiscoveryQuestions(goal);
  const storedAnswers = questions.map(q => ({
    id: q.id,
    question: q.label,
    answer: extractAnswer(answers, q.id)
  }));

  const fallback = synthesizeOfflineAnalysis({ goal, answers, signals });
  let analysis = fallback;

  if (useAi) {
    const harness = pickHeadlessHarness();
    const prompt = [
      "You are a pragmatic business consultant and principal software architect.",
      "Evaluate the following Goal honestly (say go, pivot, or no_go) and return ONLY a single JSON object with keys:",
      'verdict ("go"|"pivot"|"no_go"), confidence (0-100), verdict_rationale, market_and_competition, risks (string[]), recommended_mvp_scope (string[]), roadmap_summary, suggested_milestones ([{title, description, category, due_date}]).',
      `Allowed categories: ${MILESTONE_CATEGORIES.join(", ")}.`,
      "Prefer $0/month free-tier infrastructure by default and concrete outside-judge verification.",
      "",
      `Goal: ${goal.title}`,
      `Summary: ${goal.summary || "(none)"}`,
      `Kind: ${goal.kind} | Target: ${goal.target_type} | Detected stack: ${signals.join(", ") || "none"}`,
      `Timeline: ${goal.start_date || "today"} -> ${goal.target_date || "unset"} | Budget cap: ${goal.budget_cap_usd !== null ? `$${goal.budget_cap_usd}` : "none"}`,
      "",
      "Discovery Q&A:",
      ...storedAnswers.map(a => `- ${a.question}\n  Answer: ${a.answer || "(blank)"}`)
    ].join("\n");

    try {
      const res = runner(harness, prompt, {
        cwd: goal.target_path && fs.existsSync(goal.target_path) ? goal.target_path : process.cwd(),
        timeoutMs: 60_000
      });
      if (res?.ok && res.stdout) {
        const parsed = tryParseJsonObject(res.stdout);
        if (parsed) {
          analysis = normalizeAnalysisPayload(parsed, goal, { ...fallback, engine: `ai:${harness}` });
        }
      }
    } catch {
      // Fall back cleanly to deterministic local advisor
    }
  }

  const discoveryPatch = {
    verdict: analysis.verdict,
    confidence: analysis.confidence,
    engine: analysis.engine,
    signals,
    questions: storedAnswers,
    verdict_rationale: analysis.verdict_rationale,
    market_and_competition: analysis.market_and_competition,
    risks: analysis.risks,
    recommended_mvp_scope: analysis.recommended_mvp_scope,
    roadmap_summary: analysis.roadmap_summary,
    research_notes: analysis.market_and_competition,
    suggested_milestones: analysis.suggested_milestones
  };

  const updatedGoal = saveGoalDiscovery(goal.id, discoveryPatch, {
    nextStatus: goal.status === "draft" ? "discovery" : goal.status
  });

  return { goal: updatedGoal, discovery: updatedGoal.discovery };
}

export function applyDiscoveryToGoal(goalId, { selectedIndexes = null, createTickets = false, enclave = "" } = {}) {
  const goal = getGoal(goalId);
  if (!goal) {
    const err = new Error(`Goal '${goalId}' not found.`);
    err.statusCode = 404;
    throw err;
  }

  const suggested = Array.isArray(goal.discovery?.suggested_milestones) ? goal.discovery.suggested_milestones : [];
  if (!suggested.length) {
    const err = new Error("No discovery milestones found yet. Run Goal Discovery first.");
    err.statusCode = 400;
    throw err;
  }

  const chosen = Array.isArray(selectedIndexes)
    ? suggested.filter((_, idx) => selectedIndexes.includes(idx))
    : suggested;

  const existingTitles = new Set((goal.milestones || []).map(m => String(m.title || "").trim().toLowerCase()));
  const targetEnclave = String(enclave || goal.enclave || "default").trim() || "default";

  const addedMilestones = [];
  const createdTickets = [];
  let updatedGoal = goal;

  for (const m of chosen) {
    const normTitle = String(m.title || "").trim().toLowerCase();
    if (!normTitle || existingTitles.has(normTitle)) continue;

    let ticketId = "";
    if (createTickets) {
      const tk = createTicket(targetEnclave, {
        title: `[Goal] ${m.title}`,
        description: `${m.description || ""}\n\nGoal: ${goal.title} (${goal.id})\nCategory: ${m.category || "product"}`.trim(),
        priority: m.category === "security" || m.category === "backend" ? "P1" : "P2",
        tags: ["goal", m.category || "product"],
        initiated_by: "ui"
      });
      ticketId = tk.id;
      createdTickets.push(tk);
    }

    const out = addGoalMilestone(goal.id, {
      title: m.title,
      description: m.description || "",
      category: m.category || "product",
      due_date: m.due_date || addDaysIso(goal.start_date, 7),
      ticket_id: ticketId
    });
    addedMilestones.push(out.milestone);
    updatedGoal = out.goal;
    existingTitles.add(normTitle);
  }

  return {
    goal: updatedGoal,
    added_milestones: addedMilestones,
    created_tickets: createdTickets
  };
}
