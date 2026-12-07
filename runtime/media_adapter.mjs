/**
 * LoopCraft OL — Pay-Per-Use Design House Media Adapter (fal.ai / Replicate)
 * Zero external npm dependencies; reads FAL_KEY / REPLICATE_API_TOKEN strictly
 * from process.env at call time (never persisted to disk).
 */

import fs from "node:fs";
import path from "node:path";
import {
  assertSafePathSegment,
  canonicalPath,
  ensureDir,
  redactSecrets,
  recordSpendEntry,
  resolveEnclaveWorkspace
} from "./store.mjs";

export const MEDIA_PRESETS = {
  fal: {
    envVar: "FAL_KEY",
    draft: { model: "fal-ai/flux/schnell", cost_per_unit: 0.003 },
    final: { model: "fal-ai/flux-pro/v1.1", cost_per_unit: 0.04 }
  },
  replicate: {
    envVar: "REPLICATE_API_TOKEN",
    draft: { model: "black-forest-labs/flux-schnell", cost_per_unit: 0.003 },
    final: { model: "black-forest-labs/flux-1.1-pro", cost_per_unit: 0.04 }
  }
};

function inferExtFromContentType(ct = "", url = "") {
  const lowerCt = String(ct).toLowerCase();
  if (lowerCt.includes("jpeg") || lowerCt.includes("jpg")) return "jpg";
  if (lowerCt.includes("webp")) return "webp";
  if (lowerCt.includes("mp4")) return "mp4";
  const lowerUrl = String(url).toLowerCase().split("?")[0];
  if (lowerUrl.endsWith(".jpg") || lowerUrl.endsWith(".jpeg")) return "jpg";
  if (lowerUrl.endsWith(".webp")) return "webp";
  if (lowerUrl.endsWith(".mp4")) return "mp4";
  return "png";
}

function decodeDataUrl(dataUrl) {
  const m = String(dataUrl).match(/^data:([^;]+);base64,(.+)$/);
  if (!m) return null;
  return { contentType: m[1], buffer: Buffer.from(m[2], "base64") };
}

export async function generateMediaConcepts({
  slug,
  prompt,
  tier = "draft",
  provider = "fal",
  count = 1,
  enclave = "default",
  repoDir = "",
  ticketId = "",
  env = process.env,
  fetchImpl = globalThis.fetch
} = {}) {
  const cleanSlug = assertSafePathSegment(String(slug || "").trim().toLowerCase(), "concepts slug");
  const cleanPrompt = redactSecrets(String(prompt || "").trim());
  if (!cleanPrompt) throw new Error("A non-empty prompt is required for media concept generation.");

  const provKey = String(provider || "fal").trim().toLowerCase();
  const provSpec = MEDIA_PRESETS[provKey];
  if (!provSpec) {
    throw new Error(`Unsupported media provider '${provider}'. Supported: fal, replicate.`);
  }

  const tierKey = String(tier || "draft").trim().toLowerCase();
  if (!["draft", "final"].includes(tierKey)) {
    throw new Error(`Unsupported media tier '${tier}'. Supported: draft, final.`);
  }

  const unitCount = Math.max(1, Math.min(4, Math.floor(Number(count) || 1)));
  const preset = provSpec[tierKey];
  const apiKey = String(env?.[provSpec.envVar] || "").trim();
  if (!apiKey) {
    throw new Error(
      `Missing ${provSpec.envVar} in environment. Export ${provSpec.envVar} in your shell before running Design House media generation (LoopCraft stores zero API keys).`
    );
  }
  if (typeof fetchImpl !== "function") {
    throw new Error("Fetch API is unavailable in this Node runtime.");
  }

  const ws = resolveEnclaveWorkspace(enclave, repoDir || process.cwd());
  const baseRepo = canonicalPath(repoDir || ws.workspace_path || process.cwd());
  const artifactsRoot = path.join(baseRepo, ".loop", "artifacts");
  const conceptsDir = path.join(artifactsRoot, `concepts-${cleanSlug}`);
  ensureDir(conceptsDir);

  const t0 = Date.now();
  let assetUrls = [];
  try {
    if (provKey === "fal") {
      const resp = await fetchImpl(`https://fal.run/${preset.model}`, {
        method: "POST",
        headers: {
          Authorization: `Key ${apiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          prompt: cleanPrompt,
          num_images: unitCount,
          image_size: "landscape_16_9"
        })
      });
      if (!resp.ok) {
        const errBody = redactSecrets(await resp.text().catch(() => ""));
        throw new Error(`fal.ai returned HTTP ${resp.status}${errBody ? `: ${errBody.slice(0, 200)}` : ""}`);
      }
      const data = await resp.json();
      const imgs = Array.isArray(data?.images) ? data.images : (Array.isArray(data?.data?.images) ? data.data.images : []);
      assetUrls = imgs.map(item => (typeof item === "string" ? item : item?.url)).filter(Boolean);
    } else {
      const resp = await fetchImpl(`https://api.replicate.com/v1/models/${preset.model}/predictions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Prefer: "wait",
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          input: {
            prompt: cleanPrompt,
            num_outputs: unitCount
          }
        })
      });
      if (!resp.ok) {
        const errBody = redactSecrets(await resp.text().catch(() => ""));
        throw new Error(`Replicate returned HTTP ${resp.status}${errBody ? `: ${errBody.slice(0, 200)}` : ""}`);
      }
      const data = await resp.json();
      const out = data?.output;
      assetUrls = Array.isArray(out) ? out.filter(Boolean) : (typeof out === "string" && out ? [out] : []);
    }
  } catch (err) {
    throw new Error(redactSecrets(err?.message || String(err)));
  }

  if (!assetUrls.length) {
    throw new Error(`Provider '${provKey}' returned no media assets.`);
  }

  const savedArtifacts = [];
  for (let i = 0; i < assetUrls.length; i++) {
    const rawUrl = String(assetUrls[i]);
    let buf;
    let ext;
    const decoded = decodeDataUrl(rawUrl);
    if (decoded) {
      buf = decoded.buffer;
      ext = inferExtFromContentType(decoded.contentType, "");
    } else {
      const dl = await fetchImpl(rawUrl);
      if (!dl.ok) {
        throw new Error(redactSecrets(`Failed to download generated asset #${i + 1}: HTTP ${dl.status}`));
      }
      const ab = await dl.arrayBuffer();
      buf = Buffer.from(ab);
      ext = inferExtFromContentType(dl.headers?.get?.("content-type") || "", rawUrl);
    }
    const fileName = `concept-${i + 1}.${ext}`;
    const filePath = path.join(conceptsDir, fileName);
    fs.writeFileSync(filePath, buf);
    savedArtifacts.push({
      file: fileName,
      path: filePath,
      bytes: buf.length
    });
  }

  const durationMs = Date.now() - t0;
  const estCostUsd = Number((preset.cost_per_unit * savedArtifacts.length).toFixed(4));
  const resolvedTicket = ticketId || (/^[a-z]+-\d+$/i.test(cleanSlug) ? cleanSlug.toUpperCase() : "");

  const manifest = {
    version: "6.1",
    created_at: new Date().toISOString(),
    slug: cleanSlug,
    enclave: enclave || "default",
    ticket_id: resolvedTicket,
    provider: provKey,
    tier: tierKey,
    model: preset.model,
    prompt: cleanPrompt,
    count: savedArtifacts.length,
    est_cost_usd: estCostUsd,
    duration_ms: durationMs,
    artifacts: savedArtifacts
  };
  const manifestPath = path.join(conceptsDir, "manifest.json");
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");

  const spend = recordSpendEntry({
    enclave: enclave || "default",
    repoDir: baseRepo,
    department: "design-house",
    harness: `media:${provKey}`,
    model: preset.model,
    duration_ms: durationMs,
    cost_usd: estCostUsd,
    ticket_id: resolvedTicket,
    note: `media:${tierKey} concepts-${cleanSlug}`
  });

  return {
    ok: true,
    slug: cleanSlug,
    enclave: enclave || "default",
    provider: provKey,
    tier: tierKey,
    model: preset.model,
    artifacts_dir: conceptsDir,
    manifest_path: manifestPath,
    artifacts: savedArtifacts,
    est_cost_usd: estCostUsd,
    spend_status: spend.status
  };
}
