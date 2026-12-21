/**
 * LoopCraft OL — Zero-Dependency Stdio MCP Server (JSON-RPC 2.0)
 * Exposes LoopCraft context, board/tickets, redacted Session CV handoffs, and read-only verify status
 * so any MCP-capable CLI or voice-enabled host can orchestrate LoopCraft directly with zero stored secrets.
 */

import fs from "node:fs";
import path from "node:path";
import {
  assertSafePathSegment,
  canonicalPath,
  clarifyTicket,
  createTicket,
  ensureEnclaveScaffold,
  generateHandoffSnapshot,
  getBoard,
  getEnclaveDir,
  getOsVersion,
  getSpendStatus,
  listTickets,
  listUserSkills,
  loadLatestHandoff,
  loadWorkspaces,
  readJsonSafe,
  redactSecrets,
  rememberBrainFact,
  resolveEnclaveWorkspace,
  resolveWorkspace,
  searchBrainMemory,
  updateTicket
} from "./store.mjs";
import { generateMediaConcepts } from "./media_adapter.mjs";
import { generateDeployPlan } from "./deploy_advisor.mjs";
import {
  addGoalMilestone,
  computeGoalsSummary,
  createGoal,
  listGoals
} from "./goals.mjs";
import {
  applyDiscoveryToGoal,
  runGoalDiscovery
} from "./goal_discovery.mjs";
import { buildApprovalPlan } from "./goal_approval.mjs";

const PROTOCOL_VERSION = "2024-11-05";

export const MCP_TOOLS = [
  {
    name: "loopcraft_context",
    description: "Read enclave persona, governance profile, open ticket summary, and latest redacted handoff.",
    inputSchema: {
      type: "object",
      properties: {
        enclave: { type: "string", description: "Target enclave name (optional; defaults to bound workspace enclave)." }
      }
    }
  },
  {
    name: "loopcraft_board_get",
    description: "Read Kanban board columns, stages, WIP limits, and per-column ticket counts.",
    inputSchema: {
      type: "object",
      properties: {
        enclave: { type: "string", description: "Target enclave name." }
      }
    }
  },
  {
    name: "loopcraft_tickets_list",
    description: "List tickets in an enclave, optionally filtered by stage or column.",
    inputSchema: {
      type: "object",
      properties: {
        enclave: { type: "string" },
        stage: { type: "string", description: "Filter by stage: backlog, ready, active, gate, done." },
        column: { type: "string", description: "Filter by board column ID." }
      }
    }
  },
  {
    name: "loopcraft_ticket_create",
    description: "Create a new ticket in an enclave.",
    inputSchema: {
      type: "object",
      required: ["title"],
      properties: {
        enclave: { type: "string" },
        title: { type: "string" },
        priority: { type: "string", enum: ["P1", "P2", "P3"] },
        column: { type: "string" },
        department: { type: "string", enum: ["orchestration", "design-house", "software-house"] },
        design_signoff: { type: "string", enum: ["not_required", "pending", "approved"] },
        description: { type: "string" },
        repos: { type: "array", items: { type: "string" } }
      }
    }
  },
  {
    name: "loopcraft_ticket_update",
    description: "Update a ticket's column, priority, department, design_signoff, title, description, or proof_slug.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        enclave: { type: "string" },
        id: { type: "string" },
        column: { type: "string" },
        title: { type: "string" },
        priority: { type: "string", enum: ["P1", "P2", "P3"] },
        department: { type: "string", enum: ["orchestration", "design-house", "software-house"] },
        design_signoff: { type: "string", enum: ["not_required", "pending", "approved"] },
        description: { type: "string" },
        proof_slug: { type: "string" }
      }
    }
  },
  {
    name: "loopcraft_handoff_get",
    description: "Load the latest secret-redacted Session CV handoff for an enclave.",
    inputSchema: {
      type: "object",
      properties: {
        enclave: { type: "string" }
      }
    }
  },
  {
    name: "loopcraft_handoff_create",
    description: "Generate a deterministic, secret-scrubbed Session CV handoff (decisions.md, git, open tickets, blockers).",
    inputSchema: {
      type: "object",
      properties: {
        enclave: { type: "string" },
        ticket_id: { type: "string" },
        repo_dir: { type: "string" },
        note: { type: "string" },
        blockers: { type: "array", items: { type: "string" } },
        next_steps: { type: "array", items: { type: "string" } },
        export_slug: { type: "string" }
      }
    }
  },
  {
    name: "loopcraft_verify_status",
    description: "Read-only status of the latest verify.sh run (.loop/artifacts/last_verify.json and security summary).",
    inputSchema: {
      type: "object",
      properties: {
        enclave: { type: "string" },
        repo_dir: { type: "string" }
      }
    }
  },
  {
    name: "loopcraft_brain_remember",
    description: "Append a durable secret-redacted fact into enclave decisions.md or design.md.",
    inputSchema: {
      type: "object",
      required: ["text"],
      properties: {
        enclave: { type: "string" },
        tag: { type: "string", enum: ["design", "arch", "blocker", "note"] },
        text: { type: "string" },
        source_harness: { type: "string" }
      }
    }
  },
  {
    name: "loopcraft_brain_search",
    description: "Search enclave decisions.md, design.md, glossary.md, and conventions.md.",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        enclave: { type: "string" },
        query: { type: "string" }
      }
    }
  },
  {
    name: "loopcraft_spend_status",
    description: "Read local run & spend ledger status (.loop/spend.jsonl) and enclave/department budget caps.",
    inputSchema: {
      type: "object",
      properties: {
        enclave: { type: "string" },
        repo_dir: { type: "string" }
      }
    }
  },
  {
    name: "loopcraft_media_concepts",
    description: "Generate Design House visual concepts via fal.ai or Replicate (env-only auth, draft/final cost tiers) into .loop/artifacts/concepts-<slug>/.",
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string" },
        prompt: { type: "string" },
        tier: { type: "string", enum: ["draft", "final"] },
        provider: { type: "string", enum: ["fal", "replicate"] },
        count: { type: "integer" },
        enclave: { type: "string" },
        ticket_id: { type: "string" },
        repo_dir: { type: "string" }
      },
      required: ["slug", "prompt"]
    }
  },
  {
    name: "loopcraft_ticket_clarify",
    description: "Record Gate 0 Socratic clarifications (why, boundaries, edge_cases) on a ticket and mark clarification_status='clear'.",
    inputSchema: {
      type: "object",
      properties: {
        enclave: { type: "string" },
        id: { type: "string" },
        why: { type: "string" },
        boundaries: { type: "string" },
        edge_cases: { type: "string" },
        clear: { type: "boolean" }
      },
      required: ["id", "why", "boundaries", "edge_cases"]
    }
  },
  {
    name: "loopcraft_deploy_plan",
    description: "Advisory release-time deployment target plan from repo stack & infra signatures (zero stored credentials).",
    inputSchema: {
      type: "object",
      properties: {
        enclave: { type: "string" },
        repo_dir: { type: "string" },
        target: { type: "string", enum: ["auto", "fly", "docker", "vercel", "vps"] }
      }
    }
  },
  {
    name: "loopcraft_goals_list",
    description: "List LoopCraft Goals (repos, directories, greenfield ambitions) with progress, timeline pace, budget caps, and stalled/overdue alerts.",
    inputSchema: {
      type: "object",
      properties: {
        enclave: { type: "string", description: "Optional enclave filter." },
        status: { type: "string", enum: ["draft", "discovery", "approved", "in_progress", "paused", "completed", "archived"] }
      }
    }
  },
  {
    name: "loopcraft_goal_create",
    description: "Create a new LoopCraft Goal from any MCP host (Claude Code Desktop/CLI, Antigravity, Gemini CLI, Codex CLI) persisted in ~/.loopcraft/user/goals.json.",
    inputSchema: {
      type: "object",
      required: ["title"],
      properties: {
        title: { type: "string" },
        summary: { type: "string" },
        kind: { type: "string", enum: ["mvp", "improvement", "launch", "custom"] },
        target_type: { type: "string", enum: ["repo", "directory", "greenfield"] },
        target_path: { type: "string", description: "Optional path to existing repo or directory." },
        enclave: { type: "string", description: "Optional linked enclave name." },
        start_date: { type: "string", description: "ISO date YYYY-MM-DD." },
        target_date: { type: "string", description: "ISO target date YYYY-MM-DD." },
        autonomy_mode: { type: "string", enum: ["milestone", "end_to_end"] },
        profile: { type: "string", enum: ["observer", "governed", "patrol", "autonomous"] },
        budget_cap_usd: { type: "number", description: "Optional hard USD development budget cap." },
        stale_after_days: { type: "integer", description: "Days of inactivity before stalled nudge (default 7)." }
      }
    }
  },
  {
    name: "loopcraft_goal_discover",
    description: "Run Goal Discovery Studio (Go/Pivot/No-Go viability verdict + roadmap milestones) and optionally apply milestones or create linked Kanban tickets.",
    inputSchema: {
      type: "object",
      required: ["goal_id"],
      properties: {
        goal_id: { type: "string" },
        answers: { type: "object" },
        use_ai: { type: "boolean" },
        apply: { type: "boolean" },
        create_tickets: { type: "boolean" }
      }
    }
  },
  {
    name: "loopcraft_goal_plan",
    description: "Read a Goal's Approval Gate plan: profile confirmation prompt, $0/month free-tier infra options, capability defaults, and delegated CLI auth status.",
    inputSchema: {
      type: "object",
      required: ["goal_id"],
      properties: {
        goal_id: { type: "string" },
        check_auth: { type: "boolean" }
      }
    }
  },
  {
    name: "loopcraft_goal_milestone_add",
    description: "Add a deliverable milestone to an existing LoopCraft Goal.",
    inputSchema: {
      type: "object",
      required: ["goal_id", "title"],
      properties: {
        goal_id: { type: "string" },
        title: { type: "string" },
        description: { type: "string" },
        category: { type: "string", enum: ["product", "frontend", "backend", "qa", "security", "infra", "cicd", "deploy", "docs"] },
        due_date: { type: "string" },
        ticket_id: { type: "string" }
      }
    }
  }
];

function resolveTargetEnclave(args, cwd) {
  if (args && args.enclave !== undefined && args.enclave !== "") {
    return assertSafePathSegment(String(args.enclave), "enclave name");
  }
  const ws = resolveWorkspace(cwd);
  return ws.enclave && ws.enclave !== "unbound" ? assertSafePathSegment(ws.enclave, "enclave name") : "default";
}

function scrubTicket(t) {
  return {
    ...t,
    title: redactSecrets(t.title || ""),
    description: redactSecrets(t.description || "")
  };
}

const TOOL_HANDLERS = {
  loopcraft_context: (args, { cwd }) => {
    const enc = resolveTargetEnclave(args, cwd);
    const ws = resolveEnclaveWorkspace(enc, cwd);
    const tickets = listTickets(enc);
    const open = tickets.filter(t => t.stage !== "done").map(t => ({
      id: t.id,
      title: redactSecrets(t.title),
      column: t.column,
      stage: t.stage,
      priority: t.priority
    }));
    const decFile = path.join(getEnclaveDir(enc), "decisions.md");
    const decisionsCount = fs.existsSync(decFile)
      ? (fs.readFileSync(decFile, "utf8").match(/^##\s+/gm) || []).length
      : 0;
    const latest = loadLatestHandoff(enc);
    return {
      version: getOsVersion(),
      enclave: enc,
      workspace_path: ws.workspace_path || cwd,
      profile: ws.profile,
      level: ws.level,
      persona: ws.persona,
      decisions_count: decisionsCount,
      tickets_open: open.length,
      open_tickets: open,
      latest_handoff: latest
        ? {
          created_at: latest.created_at,
          source_harness: latest.source_harness,
          blockers: latest.blockers || [],
          next_steps: latest.next_steps || [],
          resume_prompt: latest.resume_prompt
        }
        : null
    };
  },

  loopcraft_board_get: (args, { cwd }) => {
    const enc = resolveTargetEnclave(args, cwd);
    const board = getBoard(enc);
    const tickets = listTickets(enc);
    const columns = (board.columns || []).map(col => ({
      ...col,
      count: tickets.filter(t => t.column === col.id).length
    }));
    return { enclave: enc, ticket_prefix: board.ticket_prefix, columns };
  },

  loopcraft_tickets_list: (args, { cwd }) => {
    const enc = resolveTargetEnclave(args, cwd);
    let tickets = listTickets(enc);
    if (args?.stage) tickets = tickets.filter(t => t.stage === String(args.stage));
    if (args?.column) tickets = tickets.filter(t => t.column === String(args.column));
    return { enclave: enc, count: tickets.length, tickets: tickets.map(scrubTicket) };
  },

  loopcraft_ticket_create: (args, { cwd }) => {
    const enc = resolveTargetEnclave(args, cwd);
    if (!args?.title || !String(args.title).trim()) {
      throw new Error("Ticket title is required.");
    }
    const created = createTicket(enc, {
      title: String(args.title).trim(),
      priority: args.priority || "P2",
      column: args.column || "ready-for-dev",
      department: args.department || "",
      design_signoff: args.design_signoff || "not_required",
      description: args.description || "",
      repos: Array.isArray(args.repos) ? args.repos : [],
      initiated_by: args.initiated_by || "mcp"
    });
    return { enclave: enc, ticket: scrubTicket(created) };
  },

  loopcraft_ticket_update: (args, { cwd }) => {
    const enc = resolveTargetEnclave(args, cwd);
    const id = assertSafePathSegment(String(args?.id || "").trim(), "ticket id");
    const patch = {};
    for (const k of ["column", "title", "priority", "department", "design_signoff", "description", "proof_slug"]) {
      if (args[k] !== undefined) patch[k] = args[k];
    }
    const updated = updateTicket(enc, id, patch);
    return { enclave: enc, ticket: scrubTicket(updated) };
  },

  loopcraft_handoff_get: (args, { cwd }) => {
    const enc = resolveTargetEnclave(args, cwd);
    const handoff = loadLatestHandoff(enc);
    return { enclave: enc, handoff };
  },

  loopcraft_handoff_create: (args, { cwd }) => {
    const enc = resolveTargetEnclave(args, cwd);
    const ws = resolveEnclaveWorkspace(enc, cwd);
    const handoff = generateHandoffSnapshot({
      enclave: enc,
      ticketId: args?.ticket_id || "",
      repoDir: args?.repo_dir || ws.workspace_path || cwd,
      sourceHarness: args?.source_harness || "mcp",
      note: args?.note || "",
      blockers: Array.isArray(args?.blockers) ? args.blockers : [],
      nextSteps: Array.isArray(args?.next_steps) ? args.next_steps : [],
      exportSlug: args?.export_slug || ""
    });
    return { enclave: enc, handoff };
  },

  loopcraft_verify_status: (args, { cwd }) => {
    const enc = resolveTargetEnclave(args, cwd);
    const ws = resolveEnclaveWorkspace(enc, cwd);
    const baseRepo = canonicalPath(args?.repo_dir || ws.workspace_path || cwd);
    const lastVerifyPath = path.join(baseRepo, ".loop", "artifacts", "last_verify.json");
    const secSummaryPath = path.join(baseRepo, ".loop", "artifacts", "security", "summary.json");
    return {
      enclave: enc,
      repo_dir: baseRepo,
      last_verify: readJsonSafe(lastVerifyPath, null),
      security_summary: readJsonSafe(secSummaryPath, null)
    };
  },

  loopcraft_brain_remember: (args, { cwd }) => {
    const enc = resolveTargetEnclave(args, cwd);
    return rememberBrainFact({
      enclave: enc,
      tag: args?.tag || "note",
      text: args?.text || "",
      sourceHarness: args?.source_harness || "mcp"
    });
  },

  loopcraft_brain_search: (args, { cwd }) => {
    const enc = resolveTargetEnclave(args, cwd);
    return searchBrainMemory({ enclave: enc, query: args?.query || "" });
  },

  loopcraft_spend_status: (args, { cwd }) => {
    const enc = resolveTargetEnclave(args, cwd);
    const ws = resolveEnclaveWorkspace(enc, cwd);
    return getSpendStatus({ enclave: enc, repoDir: args?.repo_dir || ws.workspace_path || cwd });
  },
  loopcraft_media_concepts: async (args, { cwd }) => {
    const enc = resolveTargetEnclave(args, cwd);
    const ws = resolveEnclaveWorkspace(enc, cwd);
    return generateMediaConcepts({
      slug: args?.slug,
      prompt: args?.prompt,
      tier: args?.tier || "draft",
      provider: args?.provider || "fal",
      count: args?.count || 1,
      enclave: enc,
      repoDir: args?.repo_dir || ws.workspace_path || cwd,
      ticketId: args?.ticket_id || ""
    });
  },
  loopcraft_ticket_clarify: (args, { cwd }) => {
    const enc = resolveTargetEnclave(args, cwd);
    return scrubTicket(clarifyTicket(enc, args?.id, {
      why: args?.why,
      boundaries: args?.boundaries,
      edge_cases: args?.edge_cases,
      clear: args?.clear !== false
    }));
  },
  loopcraft_deploy_plan: (args, { cwd }) => {
    const enc = resolveTargetEnclave(args, cwd);
    const ws = resolveEnclaveWorkspace(enc, cwd);
    return generateDeployPlan({
      enclave: enc,
      repoDir: args?.repo_dir || ws.workspace_path || cwd,
      target: args?.target || "auto"
    });
  },
  loopcraft_goals_list: (args) => {
    const goals = listGoals({
      enclave: args?.enclave ? String(args.enclave) : "",
      status: args?.status ? String(args.status) : ""
    });
    return { summary: computeGoalsSummary(goals), goals };
  },
  loopcraft_goal_create: (args) => {
    return createGoal({
      title: args?.title,
      summary: args?.summary,
      kind: args?.kind,
      target_type: args?.target_type,
      target_path: args?.target_path,
      enclave: args?.enclave,
      start_date: args?.start_date,
      target_date: args?.target_date,
      autonomy_mode: args?.autonomy_mode,
      profile: args?.profile,
      budget_cap_usd: args?.budget_cap_usd,
      stale_after_days: args?.stale_after_days
    });
  },
  loopcraft_goal_discover: (args) => {
    const runOut = runGoalDiscovery(args?.goal_id, {
      answers: args?.answers || {},
      useAi: args?.use_ai !== false
    });
    if (args?.apply || args?.create_tickets) {
      const applied = applyDiscoveryToGoal(args?.goal_id, {
        createTickets: Boolean(args?.create_tickets)
      });
      return { ...runOut, goal: applied.goal, added_milestones: applied.added_milestones, created_tickets: applied.created_tickets };
    }
    return runOut;
  },
  loopcraft_goal_plan: (args, { cwd }) => {
    return buildApprovalPlan(args?.goal_id, {
      defaultCwd: cwd,
      checkAuth: Boolean(args?.check_auth)
    });
  },
  loopcraft_goal_milestone_add: (args) => {
    return addGoalMilestone(args?.goal_id, {
      title: args?.title,
      description: args?.description,
      category: args?.category,
      due_date: args?.due_date,
      ticket_id: args?.ticket_id
    });
  }
};

function listMcpResources() {
  const enclaves = new Set(["default"]);
  for (const ws of loadWorkspaces().workspaces || []) {
    if (ws?.enclave) enclaves.add(ws.enclave);
  }
  const resources = [];
  for (const enc of enclaves) {
    try {
      const safeEnc = assertSafePathSegment(enc, "enclave name");
      resources.push(
        {
          uri: `loopcraft://enclave/${safeEnc}/decisions.md`,
          name: `${safeEnc} Architectural Decisions`,
          mimeType: "text/markdown"
        },
        {
          uri: `loopcraft://enclave/${safeEnc}/design.md`,
          name: `${safeEnc} Design Tokens & Visual Decisions`,
          mimeType: "text/markdown"
        },
        {
          uri: `loopcraft://enclave/${safeEnc}/handoff.md`,
          name: `${safeEnc} Session CV Handoff`,
          mimeType: "text/markdown"
        }
      );
    } catch {}
  }
  return resources;
}

function readMcpResource(uri) {
  const match = String(uri || "").match(/^loopcraft:\/\/enclave\/([^/]+)\/(decisions\.md|design\.md|handoff\.md)$/);
  if (!match) {
    throw new Error(`Unsupported or unsafe MCP resource URI: '${uri}'`);
  }
  const enc = assertSafePathSegment(decodeURIComponent(match[1]), "enclave name");
  const fileName = match[2];
  const dir = ensureEnclaveScaffold(enc);
  const fullPath = path.join(dir, fileName);
  let text = "";
  if (fs.existsSync(fullPath)) {
    text = redactSecrets(fs.readFileSync(fullPath, "utf8"));
  } else if (fileName === "handoff.md") {
    text = `No handoff generated yet for enclave '${enc}'. Call tool 'loopcraft_handoff_create'.\n`;
  }
  return {
    contents: [{ uri, mimeType: "text/markdown", text }]
  };
}

function listMcpPrompts() {
  return listUserSkills().map(sk => ({
    name: sk.name,
    description: sk.description,
    arguments: [
      { name: "context", description: "Optional task context", required: false }
    ]
  }));
}

function getMcpPrompt(name, args = {}) {
  const safeName = assertSafePathSegment(String(name || "").trim().toLowerCase(), "prompt name");
  const sk = listUserSkills().find(s => s.name === safeName);
  if (!sk) throw new Error(`Prompt/skill '${name}' not found.`);
  const extra = args?.context ? `\n\nContext: ${redactSecrets(String(args.context))}` : "";
  return {
    description: sk.description,
    messages: [
      {
        role: "user",
        content: { type: "text", text: `${sk.content.trim()}${extra}` }
      }
    ]
  };
}

export async function handleMcpMessage(msg, { cwd = process.cwd() } = {}) {
  if (!msg || typeof msg !== "object") {
    return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid JSON-RPC request" } };
  }
  const id = msg.id !== undefined ? msg.id : null;
  const method = String(msg.method || "");
  if (id === null || method.startsWith("notifications/")) {
    return null;
  }

  try {
    if (method === "initialize") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: {}, resources: {}, prompts: {} },
          serverInfo: { name: "loopcraft-ol", version: getOsVersion() }
        }
      };
    }
    if (method === "ping") {
      return { jsonrpc: "2.0", id, result: {} };
    }
    if (method === "tools/list") {
      return { jsonrpc: "2.0", id, result: { tools: MCP_TOOLS } };
    }
    if (method === "tools/call") {
      const name = String(msg.params?.name || "");
      const args = msg.params?.arguments && typeof msg.params.arguments === "object" ? msg.params.arguments : {};
      const handler = TOOL_HANDLERS[name];
      if (!handler) {
        return { jsonrpc: "2.0", id, error: { code: -32601, message: `Unknown tool: '${name}'` } };
      }
      try {
        const result = await handler(args, { cwd });
        const text = redactSecrets(JSON.stringify(result, null, 2));
        return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text }] } };
      } catch (toolErr) {
        return {
          jsonrpc: "2.0",
          id,
          result: { isError: true, content: [{ type: "text", text: redactSecrets(toolErr.message) }] }
        };
      }
    }
    if (method === "resources/list") {
      return { jsonrpc: "2.0", id, result: { resources: listMcpResources() } };
    }
    if (method === "resources/read") {
      const uri = msg.params?.uri;
      try {
        return { jsonrpc: "2.0", id, result: readMcpResource(uri) };
      } catch (resErr) {
        return { jsonrpc: "2.0", id, error: { code: -32602, message: redactSecrets(resErr.message) } };
      }
    }
    if (method === "prompts/list") {
      return { jsonrpc: "2.0", id, result: { prompts: listMcpPrompts() } };
    }
    if (method === "prompts/get") {
      try {
        return { jsonrpc: "2.0", id, result: getMcpPrompt(msg.params?.name, msg.params?.arguments) };
      } catch (pErr) {
        return { jsonrpc: "2.0", id, error: { code: -32602, message: redactSecrets(pErr.message) } };
      }
    }
    return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: '${method}'` } };
  } catch (err) {
    return { jsonrpc: "2.0", id, error: { code: -32603, message: redactSecrets(err.message) } };
  }
}

export function renderMcpClientConfig(client = "all") {
  const c = String(client || "all").trim().toLowerCase();
  const jsonSnippet = JSON.stringify({
    mcpServers: {
      loopcraft: {
        command: "loopcraft",
        args: ["mcp"]
      }
    }
  }, null, 2);
  const tomlSnippet = [
    "[mcp_servers.loopcraft]",
    'command = "loopcraft"',
    'args = ["mcp"]'
  ].join("\n");

  if (c === "codex") return tomlSnippet;
  if (["claude", "gemini", "antigravity"].includes(c)) return jsonSnippet;
  return [
    "# Claude Code (~/.claude.json or .mcp.json), Gemini CLI (~/.gemini/settings.json), Antigravity:",
    jsonSnippet,
    "",
    "# Codex CLI (~/.codex/config.toml):",
    tomlSnippet
  ].join("\n");
}

function writeFrame(out, payload, useContentLength) {
  const json = JSON.stringify(payload);
  if (useContentLength) {
    const bytes = Buffer.byteLength(json, "utf8");
    out.write(`Content-Length: ${bytes}\r\n\r\n${json}`);
  } else {
    out.write(`${json}\n`);
  }
}

export function startMcpStdioServer({ input = process.stdin, output = process.stdout, cwd = process.cwd() } = {}) {
  let buf = Buffer.alloc(0);

  let queue = Promise.resolve();
  const processBuffer = async () => {
    while (buf.length > 0) {
      // Strip leading CR/LF between frames
      while (buf.length > 0 && (buf[0] === 0x0d || buf[0] === 0x0a)) {
        buf = buf.subarray(1);
      }
      if (buf.length === 0) break;

      const headPreview = buf.subarray(0, Math.min(buf.length, 64)).toString("utf8");
      if (/^Content-Length:/i.test(headPreview)) {
        const sepIdx = buf.indexOf("\r\n\r\n");
        const lfSepIdx = sepIdx === -1 ? buf.indexOf("\n\n") : sepIdx;
        if (lfSepIdx === -1) break;
        const sepLen = sepIdx !== -1 ? 4 : 2;
        const headerStr = buf.subarray(0, lfSepIdx).toString("utf8");
        const match = headerStr.match(/Content-Length:\s*(\d+)/i);
        if (!match) {
          writeFrame(output, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Malformed Content-Length header" } }, true);
          buf = buf.subarray(lfSepIdx + sepLen);
          continue;
        }
        const len = Number(match[1]);
        const msgStart = lfSepIdx + sepLen;
        if (buf.length < msgStart + len) break;
        const bodyStr = buf.subarray(msgStart, msgStart + len).toString("utf8");
        buf = buf.subarray(msgStart + len);
        try {
          const parsed = JSON.parse(bodyStr);
          const reply = await handleMcpMessage(parsed, { cwd });
          if (reply) writeFrame(output, reply, true);
        } catch {
          writeFrame(output, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, true);
        }
      } else {
        const nlIdx = buf.indexOf("\n");
        if (nlIdx === -1) break;
        const line = buf.subarray(0, nlIdx).toString("utf8").trim();
        buf = buf.subarray(nlIdx + 1);
        if (!line) continue;
        try {
          const parsed = JSON.parse(line);
          const reply = await handleMcpMessage(parsed, { cwd });
          if (reply) writeFrame(output, reply, false);
        } catch {
          writeFrame(output, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, false);
        }
      }
    }
  };

  return new Promise(resolve => {
    input.on("data", chunk => {
      buf = Buffer.concat([buf, Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8")]);
      queue = queue.then(processBuffer);
    });
    input.on("end", () => queue.then(resolve));
    input.on("close", resolve);
  });
}
