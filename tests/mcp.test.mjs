import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { bindEnclave, ensureEnclaveScaffold } from "../runtime/store.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CLI = path.join(ROOT, "runtime", "cli.mjs");

function createMcpClient(cwd, env, { contentLength = false } = {}) {
  const proc = spawn("node", [CLI, "mcp"], { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
  let buf = Buffer.alloc(0);
  let stderr = "";
  const pending = new Map();

  proc.stderr.on("data", d => { stderr += d.toString(); });
  proc.stdout.on("data", chunk => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length > 0) {
      while (buf.length > 0 && (buf[0] === 0x0d || buf[0] === 0x0a)) buf = buf.subarray(1);
      if (buf.length === 0) break;
      if (contentLength) {
        const sep = buf.indexOf("\r\n\r\n");
        if (sep === -1) break;
        const header = buf.subarray(0, sep).toString("utf8");
        const m = header.match(/Content-Length:\s*(\d+)/i);
        if (!m) break;
        const len = Number(m[1]);
        if (buf.length < sep + 4 + len) break;
        const msg = JSON.parse(buf.subarray(sep + 4, sep + 4 + len).toString("utf8"));
        buf = buf.subarray(sep + 4 + len);
        const cb = pending.get(msg.id);
        if (cb) { pending.delete(msg.id); cb(msg); }
      } else {
        const nl = buf.indexOf("\n");
        if (nl === -1) break;
        const line = buf.subarray(0, nl).toString("utf8").trim();
        buf = buf.subarray(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        const cb = pending.get(msg.id);
        if (cb) { pending.delete(msg.id); cb(msg); }
      }
    }
  });

  let nextId = 1;
  const request = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params });
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Timeout waiting for ${method} (stderr: ${stderr})`));
    }, 5000);
    pending.set(id, msg => { clearTimeout(timer); resolve(msg); });
    if (contentLength) {
      proc.stdin.write(`Content-Length: ${Buffer.byteLength(payload, "utf8")}\r\n\r\n${payload}`);
    } else {
      proc.stdin.write(`${payload}\n`);
    }
  });

  const notify = (method, params = {}) => {
    const payload = JSON.stringify({ jsonrpc: "2.0", method, params });
    if (contentLength) {
      proc.stdin.write(`Content-Length: ${Buffer.byteLength(payload, "utf8")}\r\n\r\n${payload}`);
    } else {
      proc.stdin.write(`${payload}\n`);
    }
  };

  const close = () => new Promise(resolve => {
    proc.once("close", () => resolve({ stderr }));
    proc.stdin.end();
  });

  return { request, notify, close };
}

test("LOO-104: stdio MCP server tools, resources, Content-Length framing, secret redaction, and client config snippets", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "loopcraft-mcp-"));
  const fakeHome = path.join(tmpRoot, "home");
  const repoDir = path.join(tmpRoot, "repo");
  const origHome = process.env.HOME;

  try {
    process.env.HOME = fakeHome;
    fs.mkdirSync(path.join(repoDir, ".loop", "artifacts", "security"), { recursive: true });
    const gitInit = spawnSync("git", ["init", "-b", "main"], { cwd: repoDir, encoding: "utf8" });
    assert.equal(gitInit.status, 0);
    spawnSync("git", ["config", "user.email", "mcp@loopcraft.local"], { cwd: repoDir });
    spawnSync("git", ["config", "user.name", "MCP Test"], { cwd: repoDir });
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Demo\n", "utf8");
    spawnSync("git", ["add", "README.md"], { cwd: repoDir });
    spawnSync("git", ["commit", "-m", "init"], { cwd: repoDir });

    fs.writeFileSync(
      path.join(repoDir, ".loop", "artifacts", "last_verify.json"),
      JSON.stringify({ status: "PASSED", security_status: "PASSED", head_sha: "abc1234" }),
      "utf8"
    );
    fs.writeFileSync(
      path.join(repoDir, ".loop", "artifacts", "security", "summary.json"),
      JSON.stringify({ status: "PASSED", ran: ["git-secret-hygiene"], skipped_missing: [] }),
      "utf8"
    );

    const enc = "mcp-demo";
    bindEnclave({ name: enc, targetPath: repoDir, profile: "governed" });
    const encDir = ensureEnclaveScaffold(enc);
    const leakedInDecision = "sk" + "-ant-" + "decisionleak987654";
    fs.writeFileSync(
      path.join(encDir, "decisions.md"),
      `# Decisions\n\n## 2026-12-04 — Never leak ${leakedInDecision}\n`,
      "utf8"
    );

    const env = { ...process.env, HOME: fakeHome };
    const client = createMcpClient(repoDir, env, { contentLength: false });

    const init = await client.request("initialize", { protocolVersion: "2024-11-05", clientInfo: { name: "test", version: "1.0" } });
    assert.equal(init.result.serverInfo.name, "loopcraft-ol");
    client.notify("notifications/initialized", {});
    const ping = await client.request("ping");
    assert.deepEqual(ping.result, {});

    const listed = await client.request("tools/list");
    const toolNames = listed.result.tools.map(t => t.name);
    assert.equal(toolNames.length, 19);
    for (const expected of [
      "loopcraft_context",
      "loopcraft_board_get",
      "loopcraft_tickets_list",
      "loopcraft_ticket_create",
      "loopcraft_ticket_update",
      "loopcraft_handoff_get",
      "loopcraft_handoff_create",
      "loopcraft_verify_status",
      "loopcraft_brain_remember",
      "loopcraft_brain_search",
      "loopcraft_goals_list",
      "loopcraft_goal_create",
      "loopcraft_goal_discover",
      "loopcraft_goal_plan",
      "loopcraft_goal_milestone_add",
      "loopcraft_spend_status",
      "loopcraft_media_concepts",
      "loopcraft_ticket_clarify",
      "loopcraft_deploy_plan"
    ]) {
      assert.ok(toolNames.includes(expected), `Missing MCP tool ${expected}`);
    }

    // Ticket create -> list -> update -> board get
    const createdRes = await client.request("tools/call", {
      name: "loopcraft_ticket_create",
      arguments: { enclave: enc, title: "Wire voice-friendly MCP tools", priority: "P1", column: "ready-for-dev" }
    });
    const createdTicket = JSON.parse(createdRes.result.content[0].text).ticket;
    assert.ok(createdTicket.id);

    const listRes = await client.request("tools/call", { name: "loopcraft_tickets_list", arguments: { enclave: enc, stage: "ready" } });
    assert.equal(JSON.parse(listRes.result.content[0].text).count, 1);

    const updRes = await client.request("tools/call", {
      name: "loopcraft_ticket_update",
      arguments: { enclave: enc, id: createdTicket.id, column: "in-progress", proof_slug: "mcp-proof" }
    });
    assert.equal(JSON.parse(updRes.result.content[0].text).ticket.stage, "active");

    const boardRes = await client.request("tools/call", { name: "loopcraft_board_get", arguments: { enclave: enc } });
    const inProgCol = JSON.parse(boardRes.result.content[0].text).columns.find(c => c.id === "in-progress");
    assert.equal(inProgCol.count, 1);

    // Handoff create/get with secret redaction + context + verify status
    const fakeStripe = "sk" + "_live_" + "secretmcpvalue999";
    const hCreateRes = await client.request("tools/call", {
      name: "loopcraft_handoff_create",
      arguments: { enclave: enc, blockers: [`Key=${fakeStripe}`], next_steps: ["Test Content-Length"] }
    });
    const hText = hCreateRes.result.content[0].text;
    assert.equal(hText.includes(fakeStripe), false);
    assert.ok(hText.includes("[REDACTED]"));

    const hGetRes = await client.request("tools/call", { name: "loopcraft_handoff_get", arguments: { enclave: enc } });
    assert.equal(JSON.parse(hGetRes.result.content[0].text).handoff.enclave, enc);

    const ctxRes = await client.request("tools/call", { name: "loopcraft_context", arguments: { enclave: enc } });
    const ctxObj = JSON.parse(ctxRes.result.content[0].text);
    assert.equal(ctxObj.tickets_open, 1);
    assert.equal(ctxObj.decisions_count, 1);

    const verRes = await client.request("tools/call", { name: "loopcraft_verify_status", arguments: { enclave: enc } });
    const verObj = JSON.parse(verRes.result.content[0].text);
    assert.equal(verObj.last_verify.status, "PASSED");
    assert.equal(verObj.security_summary.status, "PASSED");

    // Path traversal rejection in tool
    const badRes = await client.request("tools/call", { name: "loopcraft_tickets_list", arguments: { enclave: "../../etc" } });
    assert.equal(badRes.result.isError, true);

    // Resources list & read + redaction + unsafe URI rejection
    const resList = await client.request("resources/list");
    assert.ok(resList.result.resources.some(r => r.uri === `loopcraft://enclave/${enc}/decisions.md`));
    assert.ok(resList.result.resources.some(r => r.uri === `loopcraft://enclave/${enc}/design.md`));

    // Brain remember + search + spend status + prompts/list
    const remRes = await client.request("tools/call", {
      name: "loopcraft_brain_remember",
      arguments: { enclave: enc, tag: "design", text: "Use frosted surface token" }
    });
    const remObj = JSON.parse(remRes.result.content[0].text);
    assert.equal(remObj.file, "design.md");

    const searchRes = await client.request("tools/call", {
      name: "loopcraft_brain_search",
      arguments: { enclave: enc, query: "frosted surface" }
    });
    assert.ok(JSON.parse(searchRes.result.content[0].text).matches.length >= 1);

    const spendRes = await client.request("tools/call", {
      name: "loopcraft_spend_status",
      arguments: { enclave: enc }
    });
    assert.equal(JSON.parse(spendRes.result.content[0].text).enclave, enc);

    const mediaErrRes = await client.request("tools/call", {
      name: "loopcraft_media_concepts",
      arguments: { enclave: enc, slug: "loo-107", prompt: "Concept still", provider: "fal" }
    });
    assert.equal(mediaErrRes.result.isError, true);
    assert.match(mediaErrRes.result.content[0].text, /FAL_KEY/i);

    const promptsRes = await client.request("prompts/list");
    assert.ok(Array.isArray(promptsRes.result.prompts));

    const decRead = await client.request("resources/read", { uri: `loopcraft://enclave/${enc}/decisions.md` });
    assert.equal(decRead.result.contents[0].text.includes(leakedInDecision), false);
    assert.ok(decRead.result.contents[0].text.includes("[REDACTED]"));

    const badUri = await client.request("resources/read", { uri: "loopcraft://enclave/../../etc/passwd" });
    assert.ok(badUri.error && badUri.error.code === -32602);

    const { stderr } = await client.close();
    assert.equal(stderr.trim(), "");

    // Content-Length framing verification
    const framedClient = createMcpClient(repoDir, env, { contentLength: true });
    const framedInit = await framedClient.request("initialize");
    assert.equal(framedInit.result.protocolVersion, "2024-11-05");
    await framedClient.close();

    // `loopcraft mcp config` zero-secret snippets
    const claudeCfg = spawnSync("node", [CLI, "mcp", "config", "--client", "claude"], { env, encoding: "utf8" });
    assert.equal(claudeCfg.status, 0);
    assert.deepEqual(JSON.parse(claudeCfg.stdout), {
      mcpServers: { loopcraft: { command: "loopcraft", args: ["mcp"] } }
    });

    const codexCfg = spawnSync("node", [CLI, "mcp", "config", "--client", "codex"], { env, encoding: "utf8" });
    assert.equal(codexCfg.status, 0);
    assert.ok(codexCfg.stdout.includes("[mcp_servers.loopcraft]"));
    assert.ok(codexCfg.stdout.includes('args = ["mcp"]'));

    // Goals MCP tools end-to-end (create -> list -> discover -> plan -> milestone_add)
    const goalClient = createMcpClient(repoDir, env, { contentLength: false });
    await goalClient.request("initialize", { protocolVersion: "2024-11-05", clientInfo: { name: "goals-test", version: "1.0" } });
    goalClient.notify("notifications/initialized", {});

    const gCreate = await goalClient.request("tools/call", {
      name: "loopcraft_goal_create",
      arguments: {
        title: "MCP Commercialise Demo",
        target_type: "greenfield",
        kind: "launch",
        target_date: "2027-03-01",
        budget_cap_usd: 25
      }
    });
    const createdGoal = JSON.parse(gCreate.result.content[0].text);
    assert.equal(createdGoal.title, "MCP Commercialise Demo");
    assert.equal(createdGoal.budget_cap_usd, 25);

    const gList = await goalClient.request("tools/call", { name: "loopcraft_goals_list", arguments: {} });
    const listData = JSON.parse(gList.result.content[0].text);
    assert.equal(listData.goals.length, 1);

    const gDisc = await goalClient.request("tools/call", {
      name: "loopcraft_goal_discover",
      arguments: {
        goal_id: createdGoal.id,
        use_ai: false,
        answers: {
          intent_user: "Solo founders",
          market_edge: "Zero-setup local CLI",
          success_metric: "5 pilot users",
          mvp_cutline: "Core workflow + deploy"
        }
      }
    });
    const discData = JSON.parse(gDisc.result.content[0].text);
    assert.equal(discData.discovery.verdict, "go");

    const gPlan = await goalClient.request("tools/call", {
      name: "loopcraft_goal_plan",
      arguments: { goal_id: createdGoal.id, check_auth: false }
    });
    const planData = JSON.parse(gPlan.result.content[0].text);
    assert.equal(planData.cost_plan.estimated_monthly_usd, 0);

    const gMs = await goalClient.request("tools/call", {
      name: "loopcraft_goal_milestone_add",
      arguments: { goal_id: createdGoal.id, title: "Ship landing page", category: "frontend" }
    });
    const msData = JSON.parse(gMs.result.content[0].text);
    assert.equal(msData.milestone.title, "Ship landing page");
    await goalClient.close();
  } finally {
    process.env.HOME = origHome;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
