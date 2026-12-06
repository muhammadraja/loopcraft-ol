#!/usr/bin/env node
/**
 * LoopCraft OL v6.1.0 — End-to-End Headless Browser QA Suite (Playwright)
 * Runs strictly against an isolated temporary HOME directory & dedicated port (default 4399)
 * so ~/.loopcraft/user/ and any running Control Plane on 4318 remain completely untouched.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");
const CLI = path.join(ROOT, "runtime", "cli.mjs");
const PORT = Number(process.env.E2E_PORT || 4399);
const BASE_URL = `http://127.0.0.1:${PORT}`;

async function loadPlaywright() {
  const candidates = [];
  if (process.env.PLAYWRIGHT_MODULE) candidates.push(process.env.PLAYWRIGHT_MODULE);
  try {
    return await import("playwright");
  } catch {}

  const homeDir = os.homedir();
  const npxRoot = path.join(homeDir, ".npm", "_npx");
  if (fs.existsSync(npxRoot)) {
    try {
      for (const entry of fs.readdirSync(npxRoot, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const modPath = path.join(npxRoot, entry.name, "node_modules", "playwright", "index.mjs");
        if (fs.existsSync(modPath)) candidates.push(modPath);
      }
    } catch {}
  }

  for (const cand of candidates) {
    try {
      return await import(cand.startsWith("file://") ? cand : pathToFileURL(cand).href);
    } catch {}
  }
  return null;
}

async function launchBrowser(pw) {
  try {
    return await pw.chromium.launch({ headless: true });
  } catch (err) {
    try {
      return await pw.chromium.launch({ headless: true, channel: "chrome" });
    } catch {
      throw err;
    }
  }
}

async function waitForServerReady(url, timeoutMs = 10_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for LoopCraft server at ${url}`);
}

function makeSandbox() {
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 15);
  const e2eHome = process.env.E2E_HOME || `/tmp/loopcraft-e2e-qa-${stamp}`;
  fs.rmSync(e2eHome, { recursive: true, force: true });
  fs.mkdirSync(e2eHome, { recursive: true });

  const demoRepo = path.join(e2eHome, "demo-repo");
  fs.mkdirSync(path.join(demoRepo, "src"), { recursive: true });
  fs.writeFileSync(path.join(demoRepo, "package.json"), JSON.stringify({ name: "demo-repo", version: "1.0.0" }, null, 2), "utf8");
  fs.writeFileSync(path.join(demoRepo, "src", "index.mjs"), "export const ok = true;\n", "utf8");

  const gitEnv = {
    ...process.env,
    GIT_AUTHOR_DATE: "2025-01-10T12:00:00Z",
    GIT_COMMITTER_DATE: "2025-01-10T12:00:00Z",
    GIT_AUTHOR_NAME: "LoopCraft E2E",
    GIT_AUTHOR_EMAIL: "e2e@loopcraft.local",
    GIT_COMMITTER_NAME: "LoopCraft E2E",
    GIT_COMMITTER_EMAIL: "e2e@loopcraft.local"
  };
  spawnSync("git", ["init", "-q"], { cwd: demoRepo });
  spawnSync("git", ["add", "."], { cwd: demoRepo });
  spawnSync("git", ["commit", "-q", "-m", "feat: initial legacy scaffold"], { cwd: demoRepo, env: gitEnv });

  // Seed .loop/artifacts/review.md & Proof Bundle so Journey 4 tests real Proof drawer + ADR distillation
  const loopArtifacts = path.join(demoRepo, ".loop", "artifacts");
  const proofDir = path.join(loopArtifacts, "proof-e2e-verify");
  fs.mkdirSync(proofDir, { recursive: true });
  fs.writeFileSync(
    path.join(loopArtifacts, "review.md"),
    "# Security Review\n- [BLOCKING] Always validate webhook HMAC signatures before retrying jobs.\n",
    "utf8"
  );
  fs.writeFileSync(
    path.join(proofDir, "index.html"),
    "<!doctype html><html><body style='background:#0b0e14;color:#f4f7fb;font-family:sans-serif;padding:24px'><h1>Proof Bundle: e2e-verify</h1><p>Verified clean.</p></body></html>",
    "utf8"
  );

  return { e2eHome, demoRepo };
}

async function main() {
  const pw = await loadPlaywright();
  if (!pw) {
    const msg = "Playwright package not found in node_modules or ~/.npm/_npx cache.";
    if (process.env.LOOPCRAFT_E2E_OPTIONAL === "1") {
      console.log(`⏭️  Skipping E2E browser suite (${msg})`);
      return;
    }
    console.error(`❌ ${msg} Install playwright or run via cached npx playwright.`);
    process.exit(1);
  }

  const { e2eHome, demoRepo } = makeSandbox();
  const realHome = os.homedir();
  assert.notEqual(path.resolve(e2eHome), path.resolve(realHome), "E2E_HOME must never equal real HOME");

  const serverProc = spawn("node", [CLI, "ui", "--port", String(PORT), "--no-open"], {
    cwd: demoRepo,
    env: {
      ...process.env,
      HOME: e2eHome,
      LOOPCRAFT_NO_OPEN: "1",
      LOOPCRAFT_NO_CACHE: "1"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });

  let serverLogs = "";
  serverProc.stdout.on("data", d => { serverLogs += d.toString(); });
  serverProc.stderr.on("data", d => { serverLogs += d.toString(); });

  let browser = null;
  const results = [];

  try {
    await waitForServerReady(`${BASE_URL}/`);
    browser = await launchBrowser(pw);
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    const consoleErrors = [];
    const pageErrors = [];
    const failedApiRequests = [];

    page.on("console", msg => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", err => {
      pageErrors.push(err.message || String(err));
    });
    page.on("response", res => {
      const u = res.url();
      if ((u.includes("/api/") || u.includes("/proof/")) && res.status() >= 400) {
        failedApiRequests.push(`${res.status()} ${u}`);
      }
    });

    const assertZeroErrors = (label) => {
      assert.deepEqual(consoleErrors, [], `${label}: unexpected console.error: ${consoleErrors.join(" | ")}`);
      assert.deepEqual(pageErrors, [], `${label}: unexpected pageerror: ${pageErrors.join(" | ")}`);
      assert.deepEqual(failedApiRequests, [], `${label}: failed HTTP responses: ${failedApiRequests.join(" | ")}`);
    };

    // ── Journey 1: 6-Screen Onboarding Installer ────────────────────────────
    await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
    await page.locator("#inst-step-1").waitFor({ state: "visible" });
    await page.locator("#probe-results .probe-card").first().waitFor({ state: "visible" });
    const instMascotOk = await page.evaluate(() => {
      const img = document.querySelector("#inst-step-1 img.brand-mascot");
      const noOverflow = document.documentElement.scrollWidth <= window.innerWidth + 1;
      return Boolean(img && img.complete && img.naturalWidth > 0 && noOverflow);
    });
    assert.equal(instMascotOk, true, "Installer mascot SVG must load cleanly with zero horizontal overflow");
    const probeText = await page.locator("#probe-results").innerText();
    assert.match(probeText, /Delegated CLI auth/i);
    assert.match(probeText, /0 stored keys/i);

    // Screen 1 -> Screen 2 (Workspace)
    await page.getByRole("button", { name: /Next: Workspace/i }).click();
    await page.locator("#inst-step-2").waitFor({ state: "visible" });
    await page.locator("#inst-path").fill(demoRepo);
    await page.locator("#inst-enclave").fill("demo-repo");
    await page.waitForFunction(() => {
      const txt = document.getElementById("inst-scan-box")?.textContent || "";
      return txt.includes("Topology:");
    });

    // Screen 2 -> Screen 3 (Persona: select CEO + solo mode)
    await page.getByRole("button", { name: /Next: Persona/i }).click();
    await page.locator("#inst-step-3").waitFor({ state: "visible" });
    await page.locator('#inst-archetypes [data-arch="ceo"]').click();
    await page.locator("#inst-mode").selectOption("solo");
    await page.locator("#inst-role-title").fill("CEO");
    await page.locator("#inst-role-note").fill("Executive operator driving product & quality");

    // Screen 3 -> Screen 4 (Governance)
    await page.getByRole("button", { name: /Next: Governance/i }).click();
    await page.locator("#inst-step-4").waitFor({ state: "visible" });
    await page.locator('#inst-profiles [data-prof="autonomous"].selected').waitFor({ state: "visible" });

    // Screen 4 -> Screen 5 (Skills Matrix)
    await page.getByRole("button", { name: /Next: Skill Matrix/i }).click();
    await page.locator("#inst-step-5").waitFor({ state: "visible" });
    await page.locator('#inst-skills-grid input[type="checkbox"]').first().waitFor({ state: "visible" });
    // Uncheck optional external installs so local E2E runs deterministically offline
    await page.evaluate(() => {
      document.querySelectorAll('#inst-skills-grid input[type="checkbox"]:not(:disabled)').forEach(cb => {
        cb.checked = false;
      });
    });

    // Screen 5 -> Screen 6 (Install & Launch Control Plane)
    await page.getByRole("button", { name: /Install & Compile/i }).click();
    await page.locator("#inst-step-6").waitFor({ state: "visible" });
    await page.locator("#inst-launch-btn").waitFor({ state: "visible", timeout: 25_000 });
    await page.locator("#inst-launch-btn").click();
    await page.locator("#view-dashboard.view.active").waitFor({ state: "visible" });

    const stateAfterInstall = await page.evaluate(async () => api("/api/state"));
    assert.equal(stateAfterInstall.persona.active.title, "CEO");
    assert.notEqual(stateAfterInstall.persona.active_role_id, "default-fullstack");
    assertZeroErrors("Journey 1 (Onboarding)");
    results.push("PASS | Journey 1: 6-Screen Onboarding Installer -> CEO role active");

    // ── Journey 2: Mission Control Dashboard Home & + Quick Ticket ──────────
    assert.equal(await page.locator(".mc-topnav").count(), 0, "Duplicate .mc-topnav must not exist");
    assert.equal(await page.locator("header.topbar").count(), 0, "Legacy header.topbar must not exist");
    assert.equal(await page.locator("header.folder-top").count(), 1, "Single frosted folder header must exist");
    assert.equal(await page.locator(".brand-tab").count(), 1, "Sloped brand folder tab must exist");
    assert.equal(await page.locator(".folder-nav").count(), 1, "Single top folder nav must exist");
    assert.equal(await page.locator("#view-board.view.active").count(), 0, "Board must not be active by default");
    const appMascotOk = await page.evaluate(() => {
      const img = document.querySelector(".lc-footer img.brand-mascot");
      return Boolean(img && img.complete && img.naturalWidth > 0);
    });
    assert.equal(appMascotOk, true, "Control Plane footer mascot SVG must load cleanly");

    const tokensText = await page.locator("#mc-card-tokens").innerText();
    assert.match(tokensText, /\$0\.00/, "Est. Spend / Savings must render with $ currency prefix");
    const harnessGridText = await page.locator("#mc-harness-grid").innerText();
    for (const hName of ["Antigravity", "Claude Code", "Gemini CLI", "Codex CLI"]) {
      assert.ok(harnessGridText.includes(hName), `Harness '${hName}' missing from #mc-harness-grid`);
    }
    const flowText = await page.locator("#mc-card-flow").innerText();
    assert.match(flowText, /0%/);
    const stalledText = await page.locator("#mc-card-stalled").innerText();
    assert.ok(stalledText.includes("demo-repo"), "Stalled-project nudge must detect older demo-repo");

    // Verify rate-card token & spend ingestion updates /api/state and Mission Control UI
    const postSpendState = await page.evaluate(async () => {
      await api("/api/spend", {
        method: "POST",
        body: JSON.stringify({
          enclave: "demo-repo",
          department: "software-house",
          harness: "claude",
          model: "claude-sonnet-4-5",
          input_tokens: 200000,
          output_tokens: 50000,
          cache_read_tokens: 100000,
          duration_ms: 900
        })
      });
      await refreshState(true);
      return api("/api/state?enclave=demo-repo");
    });
    assert.ok(postSpendState.dashboard.tokens_spend.total_tokens >= 250000, "Total tokens must update in /api/state");
    assert.ok(postSpendState.dashboard.tokens_spend.estimated_spend_usd > 0, "Estimated spend must be > 0 in /api/state");
    assert.ok(postSpendState.rates?.harnesses?.claude?.billing_mode === "subscription", "Rates config must be exposed in /api/state");
    await page.waitForFunction(() => {
      const txt = document.getElementById("mc-tokens-body")?.innerText || "";
      return txt.includes("250K") && txt.includes("$1.38");
    });

    // Create ticket via + Quick Ticket modal and confirm #nav-board-count increments 0 -> 1
    assert.equal((await page.locator("#nav-board-count").innerText()).trim(), "0");
    await page.getByRole("button", { name: "+ Quick Ticket" }).click();
    await page.locator("#ticket-modal.open").waitFor({ state: "visible" });
    await page.locator("#tk-title").fill("Ship Q4 billing telemetry");
    await page.getByRole("button", { name: "Create Ticket", exact: true }).click();
    await page.waitForFunction(() => (document.getElementById("nav-board-count")?.textContent || "").trim() === "1");
    assertZeroErrors("Journey 2 (Dashboard & Quick Ticket)");
    results.push("PASS | Journey 2: Mission Control Default Home + Currency + Stalled Nudge + Quick Ticket");

    // ── Journey 3: Smart Brain Session CV & Promote to Ticket ───────────────
    const logRes = spawnSync(
      "node",
      [
        CLI,
        "telemetry",
        "log",
        "--harness",
        "claude",
        "--enclave",
        "demo-repo",
        "--repo",
        "demo-repo",
        "--tokens-in",
        "12000",
        "--tokens-out",
        "3000",
        "--tokens-saved",
        "4000",
        "--files",
        "src/checkout.mjs,src/telemetry.mjs",
        "--summary",
        "Implemented checkout retry guard"
      ],
      { cwd: demoRepo, env: { ...process.env, HOME: e2eHome }, encoding: "utf8" }
    );
    assert.equal(logRes.status, 0, logRes.stderr);

    await page.getByRole("button", { name: /Refresh Sensing/i }).click();
    await page.waitForFunction(() => {
      const txt = document.getElementById("mc-card-sessions")?.innerText || "";
      return txt.includes("src/checkout.mjs") && txt.includes("Implemented checkout retry guard");
    });
    const updatedTokensText = await page.locator("#mc-card-tokens").innerText();
    assert.doesNotMatch(updatedTokensText, /15\.0K.*\$0\.00/);
    assert.match(await page.locator("#mc-card-sessions").innerText(), /Untracked changes/i);

    await page.locator('#mc-card-sessions button:has-text("Promote to Ticket")').first().click();
    await page.waitForFunction(() => (document.getElementById("nav-board-count")?.textContent || "").trim() === "2");
    await page.waitForFunction(() => {
      const txt = document.getElementById("mc-card-sessions")?.innerText || "";
      return txt.includes("DEM-") && !txt.includes("Promote to Ticket");
    });
    assertZeroErrors("Journey 3 (Smart Brain Session CV & Promote)");
    results.push("PASS | Journey 3: Smart Brain Session CV Feed & 1-Click Promote to Ticket");

    // ── Journey 4: Kanban Board Lifecycle, Proof Viewer & Decision Distillation
    await page.locator('.folder-nav [data-view="board"]').click();
    await page.locator("#view-board.view.active").waitFor({ state: "visible" });

    const targetCard = page.locator(".kanban .card", { hasText: "Implemented checkout retry guard" });
    const fallbackCard = page.locator(".kanban .card", { hasText: "checkout.mjs" });
    const card = (await targetCard.count()) > 0 ? targetCard.first() : fallbackCard.first();
    await card.waitFor({ state: "visible" });

    // Attach proof slug via Ticket Detail modal
    await card.click();
    await page.locator("#detail-modal.open").waitFor({ state: "visible" });
    const promotedTicketId = ((await page.locator("#det-id").innerText()).split("·")[0] || "").trim();
    assert.ok(promotedTicketId.startsWith("DEM-"), `Expected DEM-* ticket ID, got '${promotedTicketId}'`);
    await page.locator("#det-proof").fill("e2e-verify");
    await page.getByRole("button", { name: "Save Changes" }).click();
    await page.locator("#detail-modal.open").waitFor({ state: "hidden" });

    // Check Proof Viewer drawer opens cleanly & loads HTML proof bundle
    const cardAfterProof = page.locator(".kanban .card", { hasText: promotedTicketId });
    await cardAfterProof.getByRole("button", { name: "Proof" }).click();
    await page.locator("#proof-modal.open").waitFor({ state: "visible" });
    await page.waitForFunction(() => {
      const f = document.getElementById("proof-frame");
      return Boolean(f && f.contentDocument && f.contentDocument.body && f.contentDocument.body.innerText.includes("e2e-verify"));
    });
    await page.locator("#proof-modal .modal-close").click();
    await page.locator("#proof-modal.open").waitFor({ state: "hidden" });

    // Advance card: Ready -> In Progress -> In Review -> Complete
    await cardAfterProof.locator('button:has-text("→ In Progress")').click();
    await page.waitForFunction((id) => {
      const cards = [...document.querySelectorAll('.kanban .col')];
      const activeCol = cards.find(c => c.innerText.includes('In Progress'));
      return Boolean(activeCol && activeCol.innerText.includes(id));
    }, promotedTicketId);

    await page.locator(".kanban .card", { hasText: promotedTicketId }).locator('button:has-text("→ In Review")').click();
    await page.waitForFunction((id) => {
      const cols = [...document.querySelectorAll('.kanban .col')];
      const revCol = cols.find(c => c.innerText.includes('In Review'));
      return Boolean(revCol && revCol.innerText.includes(id));
    }, promotedTicketId);

    await page.locator(".kanban .card", { hasText: promotedTicketId }).locator('button:has-text("→ Complete")').click();
    await page.waitForFunction((id) => {
      const cols = [...document.querySelectorAll('.kanban .col')];
      const doneCol = cols.find(c => c.innerText.includes('Complete'));
      return Boolean(doneCol && doneCol.innerText.includes(id));
    }, promotedTicketId);

    // Check security status badge + Enclave Brain decisions.md distillation & history.jsonl
    assert.match(await page.locator("#hdr-sec").innerText(), /OSS Sec \d+\/4/);
    await page.locator('.folder-nav [data-view="brain"]').click();
    await page.locator("#view-brain.view.active").waitFor({ state: "visible" });
    await page.waitForFunction(() => (document.getElementById("brain-decisions")?.value || "").includes("Always validate webhook HMAC signatures"));
    const brainHistoryText = await page.locator("#brain-history").innerText();
    assert.ok(brainHistoryText.includes(promotedTicketId) && brainHistoryText.includes("ticket_completed"));
    await page.locator("#handoff-blocker").fill("Waiting on staging webhook review");
    await page.locator("#handoff-next").fill("Switch to Gemini CLI and verify");
    await page.locator("#generate-handoff-btn").click();
    await page.waitForFunction(() => {
      const txt = document.getElementById("brain-handoff-preview")?.textContent || "";
      return txt.includes("LoopCraft Session CV Handoff") && txt.includes("Waiting on staging webhook review");
    });
    // LOO-106: Brain remember + search
    await page.locator("#brain-remember-tag").selectOption("design");
    await page.locator("#brain-remember-text").fill("E2E frosted glass token rule");
    await page.locator("#brain-remember-btn").click();
    await page.locator("#brain-search-input").fill("frosted glass token");
    await page.locator("#brain-search-btn").click();
    await page.waitForFunction(() => {
      const txt = document.getElementById("brain-search-results")?.textContent || "";
      return txt.includes("design.md") && txt.includes("frosted glass token");
    });
    // LOO-109: Synaptic Constellation canvas, Graph|List toggle, inspector & Light|Dark toggle
    const canvasDims = await page.evaluate(() => {
      const c = document.getElementById("brain-constellation");
      const r = c ? c.getBoundingClientRect() : { width: 0, height: 0 };
      return { width: r.width, height: r.height };
    });
    assert.ok(canvasDims.width > 100 && canvasDims.height > 100, "Brain constellation canvas must have non-zero dimensions");

    await page.locator("#brain-mode-list").click();
    assert.equal(await page.locator("#brain-graph-panel").isVisible(), false);
    await page.locator("#brain-mode-graph").click();
    assert.equal(await page.locator("#brain-graph-panel").isVisible(), true);

    await page.evaluate(() => selectBrainNodeById("hub:enclave"));
    await page.locator("#brain-inspector.open").waitFor({ state: "visible" });

    await page.locator("#brain-theme-light").click();
    assert.equal(await page.evaluate(() => document.documentElement.getAttribute("data-theme")), "light");
    await page.locator("#brain-theme-dark").click();
    assert.equal(await page.evaluate(() => document.documentElement.getAttribute("data-theme")), "dark");

    assertZeroErrors("Journey 4 (Kanban Lifecycle, Proof & Distillation)");
    results.push("PASS | Journey 4: Kanban Lifecycle -> Proof Viewer -> decisions.md, design.md, history.jsonl & Session CV Handoff");

    // ── Journey 5: AI Role Builder UI (Generate, Preview Skills, Save & Switch)
    await page.locator('.folder-nav [data-view="onboarding"]').click();
    await page.locator("#view-onboarding.view.active").waitFor({ state: "visible" });
    await page.locator("#step-btn-2").click();
    await page.locator("#wiz-step-2").waitFor({ state: "visible" });

    await page.locator("#app-ai-role-prompt").fill("Staff Django & Security Architect overseeing APIs, Postgres migrations, and OWASP reviews");
    await page.locator("#app-ai-role-btn").click();
    await page.locator("#app-ai-role-preview").waitFor({ state: "visible" });

    const previewText = await page.locator("#app-ai-role-preview").innerText();
    assert.match(previewText, /Staff Django & Security Architect/i);
    assert.ok(previewText.length > 40, "AI Role preview should render governance_hint and focus_areas");
    assert.ok(
      previewText.includes("supabase-postgres-best-practices"),
      `AI Role preview should display preferred_skills chips; got: ${previewText}`
    );

    await page.locator("#save-role-btn").click();
    await page.waitForFunction(() => {
      const rows = [...document.querySelectorAll("#roles-list > div")];
      return rows.some(r => r.innerText.includes("Staff Django & Security Architect") && r.innerText.includes("Active Role"));
    });

    // Switch back to CEO role cleanly
    const ceoRow = page.locator("#roles-list > div", { hasText: "CEO" }).first();
    await ceoRow.getByRole("button", { name: "Switch" }).click();
    await page.waitForFunction(() => {
      const rows = [...document.querySelectorAll("#roles-list > div")];
      return rows.some(r => r.innerText.includes("CEO") && r.innerText.includes("Active Role"));
    });
    assertZeroErrors("Journey 5 (AI Role Builder & Switch)");
    results.push("PASS | Journey 5: AI Role Builder (focus_areas, governance_hint, preferred_skills) + Role Switch");

    // ── Journey 6: Kanban Card Overflow Containment & Path Pill Tooltips
    await page.locator('.folder-nav [data-view="board"]').click();
    await page.locator("#view-board.view.active").waitFor({ state: "visible" });

    const longTitle = "sec(payments,credits,memberships): harden_checkout_credit_redemption_and_webhook_verification_without_spaces";
    const longRepo = "/Users/example/very/deeply/nested/workspace/spaceframes-platform-monorepo";
    const longWorktree = "/Users/example/very/deeply/nested/workspace/.claude/worktrees/optimistic-moore-fd649b-long-branch";

    const createdOverflow = await page.evaluate(async ({ title, repo, worktree }) => {
      const enc = typeof activeEnclave !== "undefined" ? activeEnclave : "demo-repo";
      const res = await api("/api/tickets", {
        method: "POST",
        body: JSON.stringify({
          enclave: enc,
          title,
          repos: [repo],
          worktree,
          column: "ready-for-dev",
          priority: "P1",
        }),
      });
      if (typeof refreshAll === "function") await refreshAll();
      return res.ticket;
    }, { title: longTitle, repo: longRepo, worktree: longWorktree });

    const overflowCard = page.locator(".kanban .card", { hasText: createdOverflow.id });
    await overflowCard.waitFor({ state: "visible" });

    const overflowMetrics = await overflowCard.evaluate((card, expected) => {
      const cardRect = card.getBoundingClientRect();
      const titleEl = card.querySelector(".card-title");
      const tags = [...card.querySelectorAll(".meta .tag")];
      const repoTag = tags.find(el => (el.textContent || "").includes(expected.repo));
      const wtTag = tags.find(el => (el.textContent || "").includes("wt:"));
      return {
        cardScrollWidth: card.scrollWidth,
        cardClientWidth: card.clientWidth,
        titleScrollWidth: titleEl ? titleEl.scrollWidth : -1,
        titleClientWidth: titleEl ? titleEl.clientWidth : -1,
        tagsOverflowing: tags.filter(el => el.getBoundingClientRect().right > cardRect.right + 1).length,
        repoTitle: repoTag ? repoTag.getAttribute("title") : null,
        wtTitle: wtTag ? wtTag.getAttribute("title") : null,
      };
    }, { repo: longRepo });

    assert.ok(
      overflowMetrics.cardScrollWidth <= overflowMetrics.cardClientWidth + 1,
      `Card should not overflow horizontally: ${JSON.stringify(overflowMetrics)}`
    );
    assert.ok(
      overflowMetrics.titleScrollWidth <= overflowMetrics.titleClientWidth + 1,
      `Long unbroken card title should wrap inside card: ${JSON.stringify(overflowMetrics)}`
    );
    assert.equal(overflowMetrics.tagsOverflowing, 0, `No tag pills should extend past card border: ${JSON.stringify(overflowMetrics)}`);
    assert.equal(overflowMetrics.repoTitle, longRepo);
    assert.equal(overflowMetrics.wtTitle, longWorktree);

    assertZeroErrors("Journey 6 (Kanban Card Overflow & Path Tooltips)");
    results.push("PASS | Journey 6: Kanban Card Text Wrap + Truncated Path Pills & Hover Tooltips");

    for (const line of results) console.log(`✅ ${line}`);
  } finally {
    if (browser) await browser.close().catch(() => {});
    serverProc.kill("SIGTERM");
    if (process.env.KEEP_E2E_HOME !== "1") {
      fs.rmSync(e2eHome, { recursive: true, force: true });
    }
    if (process.exitCode && serverLogs) {
      console.error("--- LoopCraft E2E Server Logs ---\n" + serverLogs);
    }
  }
}

main().catch(err => {
  console.error("❌ E2E QA failure:", err);
  process.exit(1);
});
