import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  bindEnclave,
  createTicket,
  ensureEnclaveScaffold,
  generateHandoffSnapshot,
  loadLatestHandoff,
  recordTelemetryEvent,
  redactSecrets
} from "../runtime/store.mjs";
import { startControlPlane } from "../runtime/server.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CLI = path.join(ROOT, "runtime", "cli.mjs");

function gitRun(cwd, args) {
  const res = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(res.status, 0, res.stderr || res.stdout);
  return (res.stdout || "").trim();
}

test("LOO-103: redactSecrets masks tokens, Bearer headers, PEM blocks, and key=value assignments", () => {
  const stripe = "sk" + "_live_" + "abcdefghijklmnop1234";
  const anthropic = "sk" + "-ant-" + "api03_testtoken12345";
  const github = "gho" + "_" + "1234567890abcdefghij";
  const google = "AI" + "zaSyDemoKeyValue1234567890";
  const bearer = "eyJhbGciOi" + "JIUzI1NiJ9.payload.sig";
  const pem = ["-----BEGIN RSA PRIVATE ", "KEY-----\nMIIEowIBAAK\n-----END RSA PRIVATE ", "KEY-----"].join("");

  const raw = [
    `stripe=${stripe}`,
    `ant=${anthropic}`,
    `gh=${github}`,
    `g=${google}`,
    `Authorization: Bearer ${bearer}`,
    `DATABASE_PASSWORD="my-secret-pw"`,
    `WEBHOOK_SECRET=whsec_custom123`,
    pem
  ].join("\n");

  const scrubbed = redactSecrets(raw);
  for (const leak of [stripe, anthropic, github, google, bearer, "my-secret-pw", "MIIEowIBAAK"]) {
    assert.equal(scrubbed.includes(leak), false, `Secret should be redacted: ${leak}`);
  }
  assert.ok(scrubbed.includes("[REDACTED]"));
  assert.ok(scrubbed.includes("[REDACTED_PRIVATE_KEY]"));
});

test("LOO-103: Session CV handoff snapshot, CLI create/show/resume --run, context integration & /api/handoff", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "loopcraft-handoff-"));
  const fakeHome = path.join(tmpRoot, "home");
  const repoDir = path.join(tmpRoot, "repo");
  const stubBin = path.join(tmpRoot, "bin");
  const origHome = process.env.HOME;

  let srv = null;
  try {
    process.env.HOME = fakeHome;
    fs.mkdirSync(repoDir, { recursive: true });
    fs.mkdirSync(stubBin, { recursive: true });

    gitRun(repoDir, ["init", "-b", "main"]);
    gitRun(repoDir, ["config", "user.email", "handoff@loopcraft.local"]);
    gitRun(repoDir, ["config", "user.name", "Handoff Test"]);
    fs.writeFileSync(path.join(repoDir, "app.js"), "console.log('hi');\n", "utf8");
    gitRun(repoDir, ["add", "app.js"]);
    gitRun(repoDir, ["commit", "-m", "initial commit"]);

    // Untracked .env must NEVER be read or leaked into handoff artifacts
    const dotenvSecret = "dotenv" + "_secret_val_999";
    const stripeFake = "sk" + "_live_" + "000011112222";
    fs.writeFileSync(path.join(repoDir, ".env"), `STRIPE_SECRET=${stripeFake}\nAPP_SECRET=${dotenvSecret}\n`, "utf8");

    const enc = "handoff-demo";
    bindEnclave({ name: enc, targetPath: repoDir, profile: "governed" });
    const encDir = ensureEnclaveScaffold(enc);
    fs.writeFileSync(
      path.join(encDir, "decisions.md"),
      "# Architectural Decisions\n\n## 2026-12-04 — Prefer idempotent webhook handlers\nAlways validate amount_total.\n",
      "utf8"
    );
    createTicket(enc, { title: "Verify payment webhook checks", priority: "P1", column: "in-progress" });
    recordTelemetryEvent({
      harness: "claude",
      enclave: enc,
      repo: "repo",
      kind: "tool",
      files: ["app.js"],
      summary: "Hardened checkout route"
    });

    const leakInBlocker = "gho" + "_" + "99887766554433221100";
    const snap = generateHandoffSnapshot({
      enclave: enc,
      repoDir,
      sourceHarness: "claude",
      blockers: [`Token expired ${leakInBlocker}`],
      nextSteps: ["Run pytest and open PR"],
      exportSlug: "demo-handoff"
    });

    assert.equal(snap.enclave, enc);
    assert.equal(snap.source_harness, "claude");
    assert.equal(snap.git.branch, "main");
    assert.equal(snap.open_tickets.length, 1);
    assert.ok(snap.decisions.some(d => d.includes("Prefer idempotent webhook handlers")));
    assert.equal(snap.markdown.includes(dotenvSecret), false);
    assert.equal(snap.markdown.includes(leakInBlocker), false);
    assert.ok(snap.markdown.includes("[REDACTED]"));
    assert.equal(fs.existsSync(snap.handoff_json_path), true);
    assert.equal(fs.existsSync(snap.handoff_md_path), true);
    assert.equal(fs.existsSync(path.join(repoDir, ".loop", "artifacts", "handoff-demo-handoff.md")), true);

    const loaded = loadLatestHandoff(enc);
    assert.equal(loaded.enclave, enc);
    assert.equal(loaded.open_tickets[0].id, snap.open_tickets[0].id);

    // Stub claude CLI for `loopcraft handoff resume --target claude --run`
    const claudeStub = path.join(stubBin, "claude");
    fs.writeFileSync(
      claudeStub,
      `#!${process.execPath}
console.log(JSON.stringify({ delegated_ok: true, args: process.argv.slice(2) }));
`,
      { encoding: "utf8", mode: 0o755 }
    );
    fs.chmodSync(claudeStub, 0o755);

    const cliEnv = { ...process.env, HOME: fakeHome, PATH: `${stubBin}:${process.env.PATH || ""}` };
    const createRes = spawnSync("node", [CLI, "handoff", "create", "--enclave", enc, "--blocker", "Need QA pass", "--next", "Merge dev", "--json"], { cwd: repoDir, env: cliEnv, encoding: "utf8" });
    assert.equal(createRes.status, 0, createRes.stderr);
    const createdJson = JSON.parse(createRes.stdout);
    assert.deepEqual(createdJson.blockers, ["Need QA pass"]);

    const showRes = spawnSync("node", [CLI, "handoff", "show", "--enclave", enc, "--json"], { cwd: repoDir, env: cliEnv, encoding: "utf8" });
    assert.equal(showRes.status, 0, showRes.stderr);
    assert.equal(JSON.parse(showRes.stdout).enclave, enc);

    const runRes = spawnSync("node", [CLI, "handoff", "resume", "--enclave", enc, "--target", "claude", "--run", "--json"], { cwd: repoDir, env: cliEnv, encoding: "utf8" });
    assert.equal(runRes.status, 0, runRes.stderr + runRes.stdout);
    const runJson = JSON.parse(runRes.stdout);
    assert.equal(runJson.ok, true);
    const delegatedOut = JSON.parse(runJson.stdout);
    assert.equal(delegatedOut.delegated_ok, true);
    assert.equal(delegatedOut.args[0], "-p");
    assert.match(delegatedOut.args[1], /Need QA pass/);

    const ctxRes = spawnSync("node", [CLI, "context", "--json"], { cwd: repoDir, env: cliEnv, encoding: "utf8" });
    assert.equal(ctxRes.status, 0, ctxRes.stderr);
    const ctxJson = JSON.parse(ctxRes.stdout);
    assert.ok(ctxJson.latest_handoff && ctxJson.latest_handoff.handoff_md_path);

    // Server /api/handoff GET + POST + 401 guard
    srv = await startControlPlane({ port: 0, openBrowser: false, defaultCwd: repoDir, mode: "app" });
    const port = srv.server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;
    const unauth = await fetch(`${baseUrl}/api/handoff?enclave=${enc}`);
    assert.equal(unauth.status, 401);

    const pageHtml = await (await fetch(`${baseUrl}/`)).text();
    const apiToken = pageHtml.match(/name="loopcraft-token" content="([^"]+)"/)?.[1] || "";
    assert.ok(apiToken.length >= 16);
    const headers = { "X-LoopCraft-Token": apiToken, "Content-Type": "application/json" };
    const postResp = await fetch(`${baseUrl}/api/handoff`, {
      method: "POST",
      headers,
      body: JSON.stringify({ enclave: enc, blocker: "CI check pending", next: "Squash merge" })
    });
    assert.equal(postResp.status, 201);
    const postData = await postResp.json();
    assert.equal(postData.handoff.blockers[0], "CI check pending");

    const getResp = await fetch(`${baseUrl}/api/handoff?enclave=${enc}`, { headers });
    assert.equal(getResp.status, 200);
    const getData = await getResp.json();
    assert.equal(getData.handoff.next_steps[0], "Squash merge");
  } finally {
    if (srv?.server) await new Promise(resolve => srv.server.close(resolve));
    process.env.HOME = origHome;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
