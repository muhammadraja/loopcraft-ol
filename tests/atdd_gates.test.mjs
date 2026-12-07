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
const PROOF_PY = path.join(ROOT, "runtime", "proof.py");

test("LOO-110 ATDD Gates TC-1..TC-5: Socratic clarification, test contract, Red->Green TDD & multi-modal proof", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "lc-atdd-"));
  const repo = path.join(home, "repo");
  fs.mkdirSync(repo, { recursive: true });
  const prevHome = process.env.HOME;
  process.env.HOME = home;

  try {
    const store = await import(`../runtime/store.mjs?t=${Date.now()}`);
    const enc = "atdd-test";
    store.bindEnclave({ name: enc, targetPath: repo });
    store.ensureEnclaveScaffold(enc);

    // TC-1: Gate 0 — Socratic clarification blocks advancing past ready until clear
    const ticket = store.createTicket(enc, {
      title: "Add webhook replay protection",
      column: "ready-for-dev",
      atdd: true,
      proof_channels: ["cli", "ui_screenshot"]
    });
    assert.equal(ticket.clarification_status, "needs_questions");
    assert.equal(ticket.test_contract_approved, false);
    assert.equal(ticket.tdd_red_verified, false);

    assert.throws(
      () => store.updateTicket(enc, ticket.id, { column: "in-progress" }),
      /Gate 0|clarification/i
    );

    const clarified = store.clarifyTicket(enc, ticket.id, {
      why: "Prevent duplicate webhook charges",
      boundaries: "Idempotency key TTL 24h; no schema drop",
      edge_cases: "Concurrent retries & missing signature header",
      clear: true
    });
    assert.equal(clarified.clarification_status, "clear");
    assert.equal(clarified.clarifications.why, "Prevent duplicate webhook charges");

    // TC-2: Gate 1 — Plain-English Test Contract blocks in-progress until approved
    assert.throws(
      () => store.updateTicket(enc, ticket.id, { column: "in-progress" }),
      /Gate 1|test contract/i
    );

    const contracted = store.updateTicket(enc, ticket.id, {
      test_contract: [
        { id: "TC-1", why: "Block replay", given: "Seen event ID", when: "Replayed", then: "Return 200 idempotent" }
      ],
      test_contract_approved: true,
      column: "in-progress"
    });
    assert.equal(contracted.test_contract_approved, true);
    assert.equal(contracted.stage, "active");

    // TC-3 & TC-5: Gate 2 — Red-check requires failing pre-impl test & scrubs secrets
    assert.throws(
      () => store.updateTicket(enc, ticket.id, { column: "in-review" }),
      /Gate 2|tdd_red_verified|red-check/i
    );

    const leaked = "sk" + "_live_" + "redchecksecret999";
    const redRes = store.recordRedCheck(enc, ticket.id, {
      cmd: `node -e "console.error('Auth=' + '${leaked}'); process.exit(1)"`,
      repoDir: repo
    });
    assert.equal(redRes.tdd_red_verified, true);
    assert.equal(redRes.tdd_red_log.includes(leaked), false);
    assert.ok(redRes.tdd_red_log.includes("[REDACTED]"));

    const inReview = store.updateTicket(enc, ticket.id, { column: "in-review" });
    assert.equal(inReview.stage, "gate");

    // TC-4 & TC-5: Gate 3 — proof.py verifies proof_channels & scrubs secrets in proof logs
    const proofSlug = "atdd-replay";
    const proofDir = path.join(repo, ".loop", "artifacts", `proof-${proofSlug}`);
    fs.mkdirSync(proofDir, { recursive: true });

    // Run proof.py while cli.log & screenshot are missing -> manifest marks missing channels
    const p1 = spawnSync("python3", [PROOF_PY, "--slug", proofSlug, "--ticket", ticket.id, "--enclave", enc], {
      cwd: repo,
      env: { ...process.env, HOME: home },
      encoding: "utf8"
    });
    assert.equal(p1.status, 0, p1.stderr);
    const m1 = JSON.parse(fs.readFileSync(path.join(proofDir, "manifest.json"), "utf8"));
    assert.equal(m1.proof_channels_ok, false);
    assert.deepEqual(m1.missing_channels.sort(), ["cli", "ui_screenshot"]);

    // Update ticket proof_slug; advancing to done must block because channels are missing
    store.updateTicket(enc, ticket.id, { proof_slug: proofSlug });
    assert.throws(
      () => store.updateTicket(enc, ticket.id, { column: "done" }),
      /Gate 3|proof_channels|missing/i
    );

    // Provide scrubbed cli.log (with a secret to verify proof.py scrubs it) and a PNG screenshot
    const fakeBearer = "Bearer " + "eyJhbGciOiJIUzI1NiJ9.secretpayload.sig";
    fs.writeFileSync(path.join(proofDir, "cli.log"), `POST /webhook -> 200 OK\n${fakeBearer}\n`, "utf8");
    fs.writeFileSync(path.join(proofDir, "screen.png"), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));

    const p2 = spawnSync("python3", [PROOF_PY, "--slug", proofSlug, "--ticket", ticket.id, "--enclave", enc], {
      cwd: repo,
      env: { ...process.env, HOME: home },
      encoding: "utf8"
    });
    assert.equal(p2.status, 0, p2.stderr);
    const m2 = JSON.parse(fs.readFileSync(path.join(proofDir, "manifest.json"), "utf8"));
    assert.equal(m2.proof_channels_ok, true);
    assert.deepEqual(m2.missing_channels, []);

    const proofHtml = fs.readFileSync(path.join(proofDir, "index.html"), "utf8");
    assert.equal(proofHtml.includes("secretpayload"), false);
    assert.ok(proofHtml.includes("[REDACTED]"));

    const doneTicket = store.updateTicket(enc, ticket.id, { column: "done" });
    assert.equal(doneTicket.stage, "done");

    // CLI smoke check: clarify command
    const cliClarify = spawnSync("node", [CLI, "ticket", "clarify", ticket.id, "--enclave", enc, "--why", "Updated why", "--boundaries", "Strict", "--edge-cases", "Empty", "--clear"], {
      cwd: repo,
      env: { ...process.env, HOME: home },
      encoding: "utf8"
    });
    assert.equal(cliClarify.status, 0, cliClarify.stderr);
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    fs.rmSync(home, { recursive: true, force: true });
  }
});
