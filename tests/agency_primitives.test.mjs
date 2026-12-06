import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CLI = path.join(ROOT, "runtime", "cli.mjs");

function makeSandbox() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "lc-agency-"));
  const repo = path.join(home, "repo");
  fs.mkdirSync(repo, { recursive: true });
  return { home, repo };
}

function runCli(args, env, cwd) {
  return spawnSync("node", [CLI, ...args], {
    cwd,
    env: { ...process.env, ...env },
    encoding: "utf8"
  });
}

test("LOO-106 agency primitives: brain memory, skill toggles, sign-off gate, agent profiles & spend ledger", async () => {
  const { home, repo } = makeSandbox();
  const prevHome = process.env.HOME;
  process.env.HOME = home;

  try {
    const store = await import(`../runtime/store.mjs?t=${Date.now()}`);
    const enc = "agency-test";
    store.ensureEnclaveScaffold(enc);

    // 1. Brain remember & search with secret redaction
    const fakeSecret = "ghp_" + "1234567890abcdefghij1234567890abcdef";
    const remDesign = store.rememberBrainFact({
      enclave: enc,
      tag: "design",
      text: `Use frosted glass cards; token=${fakeSecret}`,
      sourceHarness: "antigravity"
    });
    assert.equal(remDesign.file, "design.md");
    assert.equal(remDesign.entry.includes(fakeSecret), false);
    assert.ok(remDesign.entry.includes("[REDACTED]"));

    const remArch = store.rememberBrainFact({
      enclave: enc,
      tag: "arch",
      text: "Zero external npm dependencies in runtime",
      sourceHarness: "claude"
    });
    assert.equal(remArch.file, "decisions.md");

    const searchRes = store.searchBrainMemory({ enclave: enc, query: "frosted glass" });
    assert.ok(searchRes.matches.some(m => m.file === "design.md"));

    // 2. Central Skill Library & per-harness toggles
    const addedSkill = store.addUserSkill({
      name: "ui-polish",
      content: "# UI Polish\nCheck spacing and contrast.\n",
      description: "Design house UI checklist"
    });
    assert.equal(addedSkill.name, "ui-polish");
    const claudeSkillFile = path.join(home, ".claude", "skills", "lc-user-ui-polish", "SKILL.md");
    assert.equal(fs.existsSync(claudeSkillFile), true);

    store.toggleUserSkill({ name: "ui-polish", harness: "claude", enabled: false });
    assert.equal(fs.existsSync(claudeSkillFile), false);
    const geminiSkillFile = path.join(home, ".gemini", "config", "skills", "lc-user-ui-polish", "SKILL.md");
    assert.equal(fs.existsSync(geminiSkillFile), true);

    // 3. Department & Design Sign-Off Gate
    const ticket = store.createTicket(enc, {
      title: "Implement glass header",
      department: "software-house",
      design_signoff: "pending",
      column: "ready-for-dev"
    });
    assert.equal(ticket.department, "software-house");
    assert.equal(ticket.design_signoff, "pending");

    assert.throws(
      () => store.updateTicket(enc, ticket.id, { column: "in-progress" }),
      /Design sign-off required/i
    );

    const approved = store.updateTicket(enc, ticket.id, { design_signoff: "approved", column: "in-progress" });
    assert.equal(approved.design_signoff, "approved");
    assert.equal(approved.stage, "active");

    // 4. Department Agent Profiles
    assert.deepEqual(store.loadUserAgents(), []);
    const createdAgent = store.createUserAgent({
      name: "brand-critic",
      role: "Brand & Contrast Critic",
      department: "design-house",
      preferred_harness: "antigravity",
      signoff_required: true
    });
    assert.equal(createdAgent.name, "brand-critic");
    assert.ok(store.loadUserAgents().some(a => a.name === "brand-critic"));

    // 5. Local Spend & Run Ledger + Budget Cap
    store.setEnclaveBudget({ enclave: enc, cap_usd: 1.5 });
    store.recordSpendEntry({
      enclave: enc,
      repoDir: repo,
      department: "design-house",
      harness: "antigravity",
      duration_ms: 1200,
      cost_usd: 0.75,
      ticket_id: ticket.id
    });
    store.recordSpendEntry({
      enclave: enc,
      repoDir: repo,
      department: "software-house",
      harness: "claude",
      duration_ms: 2400,
      cost_usd: 1.0,
      ticket_id: ticket.id
    });
    const spend = store.getSpendStatus({ enclave: enc, repoDir: repo });
    assert.equal(spend.run_count, 2);
    assert.equal(spend.over_budget, true);
    assert.equal(spend.by_department["design-house"], 0.75);

    // 6. CLI commands smoke check
    const env = { HOME: home };
    const cliRem = runCli(["brain", "remember", "--enclave", enc, "--tag", "note", "CLI fact check"], env, repo);
    assert.equal(cliRem.status, 0, cliRem.stderr);

    const cliSearch = runCli(["brain", "search", "--enclave", enc, "--json", "CLI fact"], env, repo);
    assert.equal(cliSearch.status, 0, cliSearch.stderr);
    assert.ok(JSON.parse(cliSearch.stdout).matches.length >= 1);

    const cliSpend = runCli(["spend", "status", "--enclave", enc, "--repo", repo, "--json"], env, repo);
    assert.equal(cliSpend.status, 0, cliSpend.stderr);
    assert.equal(JSON.parse(cliSpend.stdout).run_count, 2);

    // 7. Rate-card auto-calculation & Mission Control telemetry rollup
    const rates = store.saveRatesConfig({
      harnesses: {
        claude: { billing_mode: "subscription", default_model: "claude-sonnet-4-5", in_per_m: 3.0, out_per_m: 15.0, cache_read_per_m: 0.30 }
      }
    });
    assert.equal(rates.harnesses.claude.billing_mode, "subscription");

    const autoSpend = store.recordSpendEntry({
      enclave: enc,
      repoDir: repo,
      department: "software-house",
      harness: "claude",
      model: "claude-sonnet-4-5",
      input_tokens: 100000,
      output_tokens: 20000,
      cache_read_tokens: 50000,
      duration_ms: 1500
    });
    // 0.1 * 3 + 0.02 * 15 + 0.05 * 0.3 = 0.3 + 0.3 + 0.015 = 0.615
    assert.equal(autoSpend.entry.est_spend_usd, 0.615);
    assert.equal(autoSpend.entry.billing_mode, "subscription");

    const dash = store.computeDashboardMetrics(enc);
    assert.ok(dash.tokens_spend.tokens_in >= 100000);
    assert.ok(dash.tokens_spend.tokens_out >= 20000);
    assert.ok(dash.tokens_spend.cache_read_tokens >= 50000);
    assert.ok(dash.tokens_spend.estimated_spend_usd >= 0.61);
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    fs.rmSync(home, { recursive: true, force: true });
  }
});
