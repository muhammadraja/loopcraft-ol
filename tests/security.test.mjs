import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createControlPlaneServer } from "../runtime/server.mjs";
import { assertSafePathSegment, bindEnclave, getEnclaveDir } from "../runtime/store.mjs";
import { compileAllAgents, refreshOsRuntime } from "../runtime/installer_core.mjs";

function rawRequest(port, reqPath, { method = "GET", headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        path: reqPath,
        method,
        headers
      },
      res => {
        const chunks = [];
        res.on("data", c => chunks.push(c));
        res.on("end", () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text: Buffer.concat(chunks).toString("utf8")
          });
        });
      }
    );
    req.on("error", reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

test("Control Plane security hardening: per-session token auth, Host/Origin/Sec-Fetch-Site CSRF, security headers, path traversal & symlink escape", async () => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "lc-sec-home-"));
  const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), "lc-sec-ws-"));
  fs.mkdirSync(path.join(wsDir, ".git"), { recursive: true });

  // Seed proof-demo, sibling prefix proof-demo-secret, and outside target for symlink escape test
  const artifactsDir = path.join(wsDir, ".loop", "artifacts");
  const proofDemo = path.join(artifactsDir, "proof-demo");
  const proofSibling = path.join(artifactsDir, "proof-demo-secret");
  fs.mkdirSync(proofDemo, { recursive: true });
  fs.mkdirSync(proofSibling, { recursive: true });
  fs.writeFileSync(path.join(proofDemo, "index.html"), "<h1>Safe Proof</h1>", "utf8");
  fs.writeFileSync(path.join(proofSibling, "secret.txt"), "SIBLING_SECRET_LEAK", "utf8");
  const outsideFile = path.join(wsDir, "outside-secret.txt");
  fs.writeFileSync(outsideFile, "OUTSIDE_SECRET_LEAK", "utf8");
  const escapeLink = path.join(proofDemo, "escape.txt");
  fs.symlinkSync(outsideFile, escapeLink);

  const prevHome = process.env.HOME;
  process.env.HOME = fakeHome;

  // Prepare Gemini legacy agent file to verify cleanup + migration to ~/.gemini/config/agents/
  const legacyGeminiDir = path.join(fakeHome, ".gemini", "agents");
  fs.mkdirSync(legacyGeminiDir, { recursive: true });
  fs.writeFileSync(path.join(legacyGeminiDir, "loopcraft-reviewer.md"), "legacy stale agent", "utf8");
  fs.writeFileSync(path.join(legacyGeminiDir, "custom-user-agent.md"), "keep non-loopcraft file", "utf8");

  refreshOsRuntime({ forceDefaults: true });
  bindEnclave({ name: "demo", targetPath: wsDir, profile: "governed" });

  // Verify compiled Gemini agents land in ~/.gemini/config/agents/ and stale loopcraft-* in ~/.gemini/agents/ is cleaned
  assert.ok(fs.existsSync(path.join(fakeHome, ".gemini", "config", "agents", "loopcraft-reviewer.md")));
  assert.equal(fs.existsSync(path.join(legacyGeminiDir, "loopcraft-reviewer.md")), false);
  assert.ok(fs.existsSync(path.join(legacyGeminiDir, "custom-user-agent.md")));

  // Verify direct compileAllAgents("gemini") targets ~/.gemini/config/agents
  const singleRes = compileAllAgents("gemini");
  assert.ok(singleRes.written.every(p => p.startsWith(path.join(fakeHome, ".gemini", "config", "agents") + path.sep)));

  // Verify store segment & getEnclaveDir traversal protection
  assert.throws(() => assertSafePathSegment("../escape", "enclave"), /Invalid enclave/i);
  assert.throws(() => assertSafePathSegment("a/b", "enclave"), /Invalid enclave/i);
  assert.throws(() => getEnclaveDir("../../escape"), /Invalid enclave/i);

  const srv = createControlPlaneServer({ defaultCwd: wsDir });
  await new Promise(resolve => srv.listen(0, "127.0.0.1", resolve));
  const port = srv.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const tok = srv.apiToken;
  assert.ok(tok && tok.length >= 32, "Server must expose generated API token");

  try {
    // 1. /health works with localhost Host; / injects token meta & security headers
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get("x-content-type-options"), "nosniff");
    assert.equal(healthRes.headers.get("x-frame-options"), "SAMEORIGIN");
    assert.equal(healthRes.headers.get("referrer-policy"), "no-referrer");
    assert.equal(healthRes.headers.get("access-control-allow-origin"), null);

    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const htmlBody = await htmlRes.text();
    assert.match(htmlBody, new RegExp(`<meta name="loopcraft-token" content="${tok}">`));

    // 2. Missing or wrong token returns 401 on /api/* and /proof/*
    for (const [m, p] of [
      ["GET", "/api/state"],
      ["GET", "/api/probe"],
      ["GET", "/api/events"],
      ["POST", "/api/tickets"],
      ["GET", "/proof/demo/demo/index.html"]
    ]) {
      const noAuth = await fetch(`${baseUrl}${p}`, {
        method: m,
        headers: m === "POST" ? { "Content-Type": "application/json" } : {},
        body: m === "POST" ? JSON.stringify({ enclave: "demo", title: "Should fail" }) : undefined
      });
      assert.equal(noAuth.status, 401, `${m} ${p} without token must return 401`);

      const wrongAuth = await fetch(`${baseUrl}${p}`, {
        method: m,
        headers: { "X-LoopCraft-Token": "wrong-token-value" },
        body: m === "POST" ? JSON.stringify({ enclave: "demo", title: "Should fail" }) : undefined
      });
      assert.equal(wrongAuth.status, 401, `${m} ${p} with wrong token must return 401`);
    }

    // 3. Valid token succeeds via X-LoopCraft-Token, Authorization: Bearer, and ?token=
    const okHeader = await fetch(`${baseUrl}/api/probe`, { headers: { "X-LoopCraft-Token": tok } });
    assert.equal(okHeader.status, 200);

    const okBearer = await fetch(`${baseUrl}/api/state?enclave=demo`, { headers: { Authorization: `Bearer ${tok}` } });
    assert.equal(okBearer.status, 200);

    const okQueryProof = await fetch(`${baseUrl}/proof/demo/demo/index.html?token=${encodeURIComponent(tok)}`);
    assert.equal(okQueryProof.status, 200);
    assert.match(await okQueryProof.text(), /Safe Proof/);

    // 4. DNS rebinding / untrusted Host header rejected with 403
    for (const badHost of [`evil.example:${port}`, `127.0.0.1.evil.com:${port}`, "attacker.local"]) {
      const badHostRes = await rawRequest(port, "/api/state", {
        headers: { Host: badHost, "X-LoopCraft-Token": tok }
      });
      assert.equal(badHostRes.status, 403, `Host '${badHost}' must be rejected with 403`);
    }

    // 5. Cross-origin / Sec-Fetch-Site CSRF attempts rejected with 403 even with token
    for (const csrfHeaders of [
      { Origin: "https://evil.example" },
      { Origin: "null" },
      { Origin: "http://127.0.0.1:9999" },
      { "Sec-Fetch-Site": "cross-site" }
    ]) {
      const csrfRes = await rawRequest(port, "/api/tickets", {
        method: "POST",
        headers: {
          Host: `127.0.0.1:${port}`,
          "X-LoopCraft-Token": tok,
          "Content-Type": "application/json",
          ...csrfHeaders
        },
        body: JSON.stringify({ enclave: "demo", title: "CSRF blocked" })
      });
      assert.equal(csrfRes.status, 403, `CSRF headers ${JSON.stringify(csrfHeaders)} must be rejected with 403`);
    }

    // Same-origin localhost + valid token works cleanly
    const sameOriginRes = await rawRequest(port, "/api/tickets", {
      method: "POST",
      headers: {
        Host: `127.0.0.1:${port}`,
        Origin: `http://127.0.0.1:${port}`,
        "Sec-Fetch-Site": "same-origin",
        "X-LoopCraft-Token": tok,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ enclave: "demo", title: "Authorized same-origin ticket" })
    });
    assert.equal(sameOriginRes.status, 201);

    // 6. Path traversal & symlink escape blocked across /proof/* and /api/brain/*
    for (const badProofPath of [
      "/proof/demo/demo/%2e%2e%2foutside-secret.txt",
      "/proof/demo/demo/..%2fproof-demo-secret%2fsecret.txt",
      "/proof/demo/..%2fdemo/index.html",
      "/proof/demo/demo/escape.txt"
    ]) {
      const travRes = await rawRequest(port, `${badProofPath}?token=${encodeURIComponent(tok)}`, {
        headers: { Host: `127.0.0.1:${port}` }
      });
      assert.ok([400, 403, 404].includes(travRes.status), `${badProofPath} returned unexpected ${travRes.status}`);
      assert.doesNotMatch(travRes.text, /SECRET_LEAK/);
    }

    const brainEscape = await fetch(`${baseUrl}/api/brain/%2e%2e%2f%2e%2e%2fevil`, {
      method: "POST",
      headers: { "X-LoopCraft-Token": tok, "Content-Type": "application/json" },
      body: JSON.stringify({ decisions: "pwned" })
    });
    assert.equal(brainEscape.status, 400);

    const stateEscape = await fetch(`${baseUrl}/api/state?enclave=${encodeURIComponent("../evil")}`, {
      headers: { "X-LoopCraft-Token": tok }
    });
    assert.equal(stateEscape.status, 400);

    // 7. LOO-105: Offline mascot SVG asset & zero external Google Fonts CDN references
    const mascotRes = await fetch(`${baseUrl}/mascot.svg`);
    assert.equal(mascotRes.status, 200);
    assert.match(mascotRes.headers.get("content-type") || "", /image\/svg\+xml/i);
    const mascotSvg = await mascotRes.text();
    assert.ok(mascotSvg.includes("<svg"));

    for (const mode of ["installer", "app"]) {
      const htmlRes = await fetch(`${baseUrl}/?mode=${mode}`);
      assert.equal(htmlRes.status, 200);
      const htmlText = await htmlRes.text();
      assert.doesNotMatch(htmlText, /fonts\.googleapis\.com|fonts\.gstatic\.com/i);
    }
  } finally {
    srv.close();
    process.env.HOME = prevHome;
    fs.rmSync(fakeHome, { recursive: true, force: true });
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});
