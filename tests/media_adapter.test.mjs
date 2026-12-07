import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("LOO-107 media adapter: env-only auth, draft/final presets, artifact manifest, redaction & spend rollup", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "lc-media-"));
  const repo = path.join(home, "repo");
  fs.mkdirSync(repo, { recursive: true });
  const prevHome = process.env.HOME;
  process.env.HOME = home;

  try {
    const { generateMediaConcepts } = await import(`../runtime/media_adapter.mjs?t=${Date.now()}`);
    const { getSpendStatus } = await import(`../runtime/store.mjs?t=${Date.now()}`);

    // 1. Missing env var fails fast without persisting any credentials
    await assert.rejects(
      () => generateMediaConcepts({ slug: "loo-107", prompt: "Glass cockpit UI", provider: "fal", env: {}, repoDir: repo }),
      /Missing FAL_KEY/i
    );

    // 2. Path traversal rejection
    await assert.rejects(
      () => generateMediaConcepts({ slug: "../etc", prompt: "Test", provider: "fal", env: { FAL_KEY: "test" }, repoDir: repo }),
      /Invalid concepts slug/i
    );

    // 3. fal.ai draft preset with mocked fetchImpl + secret scrubbing
    const fakePng = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const leakedPromptToken = "ghp_" + "1234567890abcdefghij1234567890abcdef";
    const falKey = "fal_" + "secret_key_for_test_only";
    let falAuthHeader = "";

    const falFetch = async (url, opts) => {
      if (String(url).startsWith("https://fal.run/")) {
        falAuthHeader = opts?.headers?.Authorization || "";
        return {
          ok: true,
          status: 200,
          json: async () => ({ images: [{ url: "https://cdn.example.test/draft-1.png" }] })
        };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => "image/png" },
        arrayBuffer: async () => fakePng.buffer.slice(fakePng.byteOffset, fakePng.byteOffset + fakePng.byteLength)
      };
    };

    const falOut = await generateMediaConcepts({
      slug: "LOO-107",
      prompt: `Frosted glass dashboard token=${leakedPromptToken}`,
      tier: "draft",
      provider: "fal",
      enclave: "media-test",
      repoDir: repo,
      env: { FAL_KEY: falKey },
      fetchImpl: falFetch
    });

    assert.equal(falAuthHeader, `Key ${falKey}`);
    assert.equal(falOut.tier, "draft");
    assert.equal(falOut.model, "fal-ai/flux/schnell");
    assert.equal(falOut.est_cost_usd, 0.003);
    assert.equal(fs.existsSync(falOut.manifest_path), true);
    assert.equal(fs.existsSync(falOut.artifacts[0].path), true);

    const manifestRaw = fs.readFileSync(falOut.manifest_path, "utf8");
    assert.equal(manifestRaw.includes(leakedPromptToken), false);
    assert.equal(manifestRaw.includes(falKey), false);
    assert.ok(manifestRaw.includes("[REDACTED]"));

    // 4. Replicate final preset with mocked fetchImpl
    const repToken = "r8_" + "replicate_secret_for_test";
    const repFetch = async (url) => {
      if (String(url).includes("api.replicate.com")) {
        return {
          ok: true,
          status: 201,
          json: async () => ({ output: ["https://cdn.example.test/final-1.webp"] })
        };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => "image/webp" },
        arrayBuffer: async () => fakePng.buffer.slice(fakePng.byteOffset, fakePng.byteOffset + fakePng.byteLength)
      };
    };

    const repOut = await generateMediaConcepts({
      slug: "hero-final",
      prompt: "Final glass render",
      tier: "final",
      provider: "replicate",
      enclave: "media-test",
      repoDir: repo,
      env: { REPLICATE_API_TOKEN: repToken },
      fetchImpl: repFetch
    });

    assert.equal(repOut.tier, "final");
    assert.equal(repOut.model, "black-forest-labs/flux-1.1-pro");
    assert.equal(repOut.est_cost_usd, 0.04);

    // 5. Error responses scrub leaked secrets
    await assert.rejects(
      () => generateMediaConcepts({
        slug: "err-test",
        prompt: "Error test",
        provider: "fal",
        enclave: "media-test",
        repoDir: repo,
        env: { FAL_KEY: falKey },
        fetchImpl: async () => ({ ok: false, status: 401, text: async () => `Invalid Authorization: Bearer ${leakedPromptToken}` })
      }),
      err => !err.message.includes(leakedPromptToken) && err.message.includes("[REDACTED]")
    );

    // 6. Spend ledger rollup
    const spend = getSpendStatus({ enclave: "media-test", repoDir: repo });
    assert.equal(spend.run_count, 2);
    assert.equal(spend.by_department["design-house"], 0.043);
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    fs.rmSync(home, { recursive: true, force: true });
  }
});
