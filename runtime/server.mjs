#!/usr/bin/env node
/**
 * LoopCraft Orchestration Layer (LoopCraft OL) v6.1.0 — Liquid Glassmorphic Local Control Plane (http://127.0.0.1:4318)
 * Features:
 *   1. Storytelling Geometric SVG Logo ("LoopCraft" — interlocking code chevrons forming an infinite forge loop)
 *   2. Liquid Glassmorphism UI (backdrop-filter blur/saturate, specular rim highlights, drifting ambient mesh)
 *   3. 3-Way Theme Engine: Dark (default) · Light · System (live prefers-color-scheme sync)
 *   4. Dynamic Stepped Onboarding & Multi-Role Persona Studio (progressive disclosure, live folder stack scan)
 *   5. Jira-Familiar + Customizable Drag-and-Drop Kanban Board, Slide-Over Ticket Drawer & Proof Viewer
 *   6. Selective Skill Matrix with live install/audit states & ⌘K Command Palette
 */

import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync, execFile } from "node:child_process";
import {
  getHome,
  getLcHome,
  getUserHome,
  getOsVersion,
  isInstalled,
  writeInstalledManifest,
  installSkillSafely,
  probeEnvironment,
  distillEnclaveBrain,
  generateHandoffSnapshot,
  loadLatestHandoff,
  checkForUpdates,
  applyUpdate,
  canonicalPath,
  assertSafePathSegment,
  hasBin,
  findInstalledSkillDirs,
  getCatalog,
  loadPersonas,
  savePersonas,
  getActivePersona,
  upsertRole,
  deleteRole,
  generateRoleFromPrompt,
  scanStackSignals,
  discoverCandidateWorkspaces,
  computeSkillRecommendations,
  loadWorkspaces,
  getEnclaveDir,
  bindEnclave,
  resolveWorkspace,
  resolveEnclaveWorkspace,
  getBoard,
  addBoardColumn,
  renameBoardColumn,
  removeBoardColumn,
  listTickets,
  createTicket,
  updateTicket,
  deleteTicket,
  computeDashboardMetrics,
  recordTelemetryEvent,
  listSessions,
  promoteSessionToTicket,
  smartIntakeTicket,
  listEnclaveHistory,
  rememberBrainFact,
  searchBrainMemory,
  listUserSkills,
  addUserSkill,
  toggleUserSkill,
  loadUserAgents,
  createUserAgent,
  getSpendStatus,
  recordSpendEntry,
  setEnclaveBudget,
  loadRatesConfig
} from "./store.mjs";
import { refreshOsRuntime } from "./installer_core.mjs";
import {
  listGoals,
  getGoal,
  computeGoalsSummary,
  createGoal,
  updateGoal,
  deleteGoal,
  addGoalMilestone,
  updateGoalMilestone,
  deleteGoalMilestone,
  markGoalCelebrated
} from "./goals.mjs";
import {
  buildDiscoveryQuestions,
  runGoalDiscovery,
  applyDiscoveryToGoal
} from "./goal_discovery.mjs";
import {
  buildApprovalPlan,
  approveGoal
} from "./goal_approval.mjs";
import { runGoal } from "./goal_runner.mjs";

const LOOPCRAFT_LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <defs>
    <linearGradient id="lc-bg" x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#1C202B"/>
      <stop offset="100%" stop-color="#131720"/>
    </linearGradient>
    <linearGradient id="lc-loop-a" x1="12" y1="20" x2="52" y2="44" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#BEF264"/>
      <stop offset="100%" stop-color="#86EFAC"/>
    </linearGradient>
    <linearGradient id="lc-loop-b" x1="52" y1="20" x2="12" y2="44" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#38BDF8"/>
      <stop offset="100%" stop-color="#60A5FA"/>
    </linearGradient>
  </defs>
  <rect x="3" y="3" width="58" height="58" rx="16" fill="url(#lc-bg)" stroke="rgba(255,255,255,0.22)" stroke-width="1.5"/>
  <!-- Left Code Chevron '<' curving into continuous upper loop (Cyber Lime) -->
  <path d="M23 21L13 32L23 43C27.5 43 30.5 37.5 32 32C33.5 26.5 36.5 21 41 21" stroke="url(#lc-loop-a)" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>
  <!-- Right Code Chevron '>' curving into continuous lower loop (Electric Neon Blue) -->
  <path d="M41 43L51 32L41 21C36.5 21 33.5 26.5 32 32C30.5 37.5 27.5 43 23 43" stroke="url(#lc-loop-b)" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>
  <!-- Central Verification Nexus Diamond (Cyber Lime + Crisp White Core) -->
  <path d="M32 25.6L35.6 32L32 38.4L28.4 32Z" fill="#BEF264"/>
  <path d="M32 28.8L33.8 32L32 35.2L30.2 32Z" fill="#F8FAFC"/>
</svg>`;

const LOOPCRAFT_MASCOT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" fill="none">
  <defs>
    <linearGradient id="lcm-shell" x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#1C202B"/>
      <stop offset="100%" stop-color="#131720"/>
    </linearGradient>
    <linearGradient id="lcm-rim" x1="12" y1="10" x2="52" y2="54" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#BEF264"/>
      <stop offset="100%" stop-color="#38BDF8"/>
    </linearGradient>
  </defs>
  <rect x="3" y="3" width="58" height="58" rx="16" fill="url(#lcm-shell)" stroke="rgba(255,255,255,0.22)" stroke-width="1.5"/>
  <line x1="32" y1="10" x2="32" y2="17" stroke="url(#lcm-rim)" stroke-width="2.4" stroke-linecap="round"/>
  <path d="M32 6.5L35 10L32 13.5L29 10Z" fill="#BEF264"/>
  <rect x="12" y="18" width="40" height="28" rx="10" fill="#0F172A" stroke="url(#lcm-rim)" stroke-width="2"/>
  <path d="M25 27L20 32L25 37" stroke="#BEF264" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M39 27L44 32L39 37" stroke="#38BDF8" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M32 27.5L35.2 32L32 36.5L28.8 32Z" fill="#BEF264"/>
  <path d="M32 29.8L33.6 32L32 34.2L30.4 32Z" fill="#F8FAFC"/>
  <rect x="22" y="50" width="20" height="3.2" rx="1.6" fill="url(#lcm-rim)" opacity="0.85"/>
</svg>`;

const LOOPCRAFT_WORDMARK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 280 64" width="280" height="64" fill="none">
  <defs>
    <linearGradient id="lcw-bg" x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#1C202B"/>
      <stop offset="100%" stop-color="#131720"/>
    </linearGradient>
    <linearGradient id="lcw-loop-a" x1="12" y1="20" x2="52" y2="44" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#BEF264"/>
      <stop offset="100%" stop-color="#86EFAC"/>
    </linearGradient>
    <linearGradient id="lcw-loop-b" x1="52" y1="20" x2="12" y2="44" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#38BDF8"/>
      <stop offset="100%" stop-color="#60A5FA"/>
    </linearGradient>
  </defs>
  <rect x="3" y="3" width="58" height="58" rx="16" fill="url(#lcw-bg)" stroke="rgba(255,255,255,0.22)" stroke-width="1.5"/>
  <path d="M23 21L13 32L23 43C27.5 43 30.5 37.5 32 32C33.5 26.5 36.5 21 41 21" stroke="url(#lcw-loop-a)" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M41 43L51 32L41 21C36.5 21 33.5 26.5 32 32C30.5 37.5 27.5 43 23 43" stroke="url(#lcw-loop-b)" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M32 25.6L35.6 32L32 38.4L28.4 32Z" fill="#BEF264"/>
  <path d="M32 28.8L33.8 32L32 35.2L30.2 32Z" fill="#F8FAFC"/>
  <text x="78" y="43" font-family="'Space Grotesk', -apple-system, BlinkMacSystemFont, sans-serif" font-weight="700" font-size="34" letter-spacing="-1.2"><tspan fill="#F4F7FC">Loop</tspan><tspan fill="#BEF264">Craft</tspan><tspan fill="#38BDF8">.</tspan></text>
</svg>`;

function sendJson(res, status, data) {
  const body = JSON.stringify(data, null, 2);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", chunk => {
      raw += chunk;
      if (raw.length > 2_000_000) {
        reject(new Error("Payload too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function getDoctorSummary() {
  const secBins = ["gitleaks", "opengrep", "trivy", "osv-scanner"];
  const scanners = secBins.map(b => {
    const ok = hasBin(b) || (b === "opengrep" && hasBin("semgrep"));
    return { id: b, ok };
  });
  return {
    scanners,
    scanners_ready: `${scanners.filter(s => s.ok).length}/4`,
    rtk: hasBin("rtk"),
    graphify: hasBin("graphify") || findInstalledSkillDirs().has("graphify"),
    node: process.version
  };
}

async function defaultBrowseFolder() {
  const unsupportedMsg = "Native folder dialog unavailable in this environment — paste the directory path directly.";

  if (process.platform === "darwin") {
    return new Promise(resolve => {
      execFile(
        "osascript",
        ["-e", 'POSIX path of (choose folder with prompt "Select Workspace or Repository Folder")'],
        { timeout: 120_000 },
        (err, stdout, stderr) => {
          if (err) {
            const msg = `${stderr || ""} ${err.message || ""}`;
            if (msg.includes("User canceled") || msg.includes("-128")) {
              return resolve({ ok: false, canceled: true, path: "" });
            }
            if (msg.includes("-10810") || /windowserver|no user interaction|connection invalid/i.test(msg)) {
              return resolve({ ok: false, unsupported: true, message: unsupportedMsg, path: "" });
            }
            return resolve({ ok: false, error: (stderr || err.message || "Folder picker failed").trim(), path: "" });
          }
          const picked = canonicalPath(String(stdout || "").trim());
          resolve({ ok: Boolean(picked), path: picked });
        }
      );
    });
  }

  if (process.platform === "win32") {
    return new Promise(resolve => {
      const ps = [
        "Add-Type -AssemblyName System.Windows.Forms",
        "$f = New-Object System.Windows.Forms.FolderBrowserDialog",
        "$f.Description = 'Select Workspace or Repository Folder'",
        "if ($f.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $f.SelectedPath }"
      ].join("; ");
      execFile("powershell.exe", ["-NoProfile", "-STA", "-Command", ps], { timeout: 120_000 }, (err, stdout) => {
        if (err) return resolve({ ok: false, unsupported: true, message: unsupportedMsg, path: "" });
        const picked = canonicalPath(String(stdout || "").trim());
        if (!picked) return resolve({ ok: false, canceled: true, path: "" });
        resolve({ ok: true, path: picked });
      });
    });
  }

  if (process.platform === "linux") {
    if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
      return { ok: false, unsupported: true, message: unsupportedMsg, path: "" };
    }
    const tool = hasBin("zenity") ? ["zenity", ["--file-selection", "--directory", "--title=Select Workspace or Repository Folder"]]
      : (hasBin("kdialog") ? ["kdialog", ["--getexistingdirectory", os.homedir()]] : null);
    if (!tool) {
      return { ok: false, unsupported: true, message: unsupportedMsg, path: "" };
    }
    return new Promise(resolve => {
      execFile(tool[0], tool[1], { timeout: 120_000 }, (err, stdout) => {
        if (err) {
          if (err.code === 1) return resolve({ ok: false, canceled: true, path: "" });
          return resolve({ ok: false, unsupported: true, message: unsupportedMsg, path: "" });
        }
        const picked = canonicalPath(String(stdout || "").trim());
        resolve({ ok: Boolean(picked), path: picked });
      });
    });
  }

  return { ok: false, unsupported: true, message: unsupportedMsg, path: "" };
}

const RUNTIME_DIR = path.dirname(new URL(import.meta.url).pathname);

function isLocalHostHeader(hostHeader) {
  const raw = String(hostHeader || "").trim();
  return /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(raw);
}

function isAllowedOrigin(originHeader, hostHeader) {
  if (!originHeader) return true;
  if (String(originHeader).trim().toLowerCase() === "null") return false;
  try {
    const u = new URL(String(originHeader));
    if (u.protocol !== "http:") return false;
    const host = u.hostname.toLowerCase();
    if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1" && host !== "[::1]") return false;
    const hostPortMatch = String(hostHeader || "").trim().match(/^(?:127\.0\.0\.1|localhost|\[::1\]):(\d+)$/i);
    if (hostPortMatch) {
      if (u.port !== hostPortMatch[1]) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a || ""), "utf8");
  const bufB = Buffer.from(String(b || ""), "utf8");
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyApiToken(req, url, expectedToken) {
  const hdrToken = req.headers["x-loopcraft-token"];
  if (typeof hdrToken === "string" && timingSafeEqualStr(hdrToken, expectedToken)) return true;
  const auth = String(req.headers.authorization || "");
  if (/^Bearer\s+/i.test(auth) && timingSafeEqualStr(auth.replace(/^Bearer\s+/i, "").trim(), expectedToken)) return true;
  const qToken = url.searchParams.get("token");
  if (qToken && timingSafeEqualStr(qToken, expectedToken)) return true;
  return false;
}

function renderPage(mode, apiToken = "") {
  const baseHtml = fs.readFileSync(path.join(RUNTIME_DIR, "base.html"), "utf8");
  const fragName = mode === "installer" ? "installer.html" : "app.html";
  const fragRaw = fs.readFileSync(path.join(RUNTIME_DIR, fragName), "utf8");
  const [contentRaw, scriptRaw = ""] = fragRaw.split("<!-- SCRIPT -->");
  const cleanContent = contentRaw.replace("<!-- CONTENT -->", "").trim();
  const safeToken = String(apiToken || "").replace(/[^a-zA-Z0-9._-]/g, "");
  return baseHtml
    .replace("{{API_TOKEN}}", () => safeToken)
    .replace("{{BODY_CLASS}}", () => (mode === "installer" ? "mode-installer" : "mode-app"))
    .replace("{{TOP_CONTROLS}}", () => "")
    .replace("{{CONTENT}}", () => cleanContent)
    .replace("{{PAGE_SCRIPT}}", () => scriptRaw.trim());
}

export function createControlPlaneServer({ defaultCwd = process.cwd(), browseFolder = defaultBrowseFolder, apiToken = "" } = {}) {
  const serverToken = String(apiToken || process.env.LOOPCRAFT_API_TOKEN || crypto.randomBytes(32).toString("hex"));
  const sseClients = new Set();
  let watcher = null;
  let watchDebounce = null;

  function broadcastSse(eventName, payload = {}) {
    const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(frame);
      } catch {
        sseClients.delete(client);
      }
    }
  }

  const userDir = getUserHome();
  try {
    fs.mkdirSync(userDir, { recursive: true });
    watcher = fs.watch(userDir, { recursive: true }, () => {
      clearTimeout(watchDebounce);
      watchDebounce = setTimeout(() => {
        broadcastSse("state-changed", { source: "fs", ts: Date.now() });
      }, 200);
      if (watchDebounce.unref) watchDebounce.unref();
    });
  } catch {
    try {
      watcher = fs.watch(userDir, () => {
        clearTimeout(watchDebounce);
        watchDebounce = setTimeout(() => {
          broadcastSse("state-changed", { source: "fs", ts: Date.now() });
        }, 200);
        if (watchDebounce.unref) watchDebounce.unref();
      });
    } catch {}
  }

  const keepalive = setInterval(() => {
    for (const client of sseClients) {
      try {
        client.write(": ping\n\n");
      } catch {
        sseClients.delete(client);
      }
    }
  }, 25_000);
  if (keepalive.unref) keepalive.unref();

  const server = http.createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Referrer-Policy", "no-referrer");
    try {
      if (!isLocalHostHeader(req.headers.host)) {
        return sendJson(res, 403, { error: "Forbidden: invalid Host header" });
      }
      if (!isAllowedOrigin(req.headers.origin, req.headers.host)) {
        return sendJson(res, 403, { error: "Forbidden: cross-origin request rejected" });
      }

      const url = new URL(req.url || "/", "http://127.0.0.1");
      const pathname = url.pathname;
      const fetchSite = String(req.headers["sec-fetch-site"] || "").trim().toLowerCase();
      const isProtectedPath = pathname.startsWith("/api/") || pathname.startsWith("/proof/");
      const isMutating = !["GET", "HEAD"].includes(req.method || "GET");
      if (fetchSite && (isProtectedPath || isMutating) && fetchSite !== "same-origin" && fetchSite !== "none") {
        return sendJson(res, 403, { error: "Forbidden: cross-site request rejected" });
      }

      if (req.method === "GET" && pathname === "/health") {
        return sendJson(res, 200, { ok: true, version: getOsVersion() });
      }

      if (req.method === "GET" && pathname === "/") {
        const modeParam = url.searchParams.get("mode");
        const pageMode = (modeParam === "installer" || (!isInstalled() && modeParam !== "app")) ? "installer" : "app";
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        res.end(renderPage(pageMode, serverToken));
        return;
      }

      if (req.method === "GET" && pathname === "/logo.svg") {
        res.writeHead(200, { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "public, max-age=3600" });
        res.end(LOOPCRAFT_LOGO_SVG);
        return;
      }

      if (req.method === "GET" && pathname === "/logo-wordmark.svg") {
        res.writeHead(200, { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "public, max-age=3600" });
        res.end(LOOPCRAFT_WORDMARK_SVG);
        return;
      }

      if (req.method === "GET" && pathname === "/mascot.svg") {
        res.writeHead(200, { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "public, max-age=3600" });
        res.end(LOOPCRAFT_MASCOT_SVG);
        return;
      }

      if (isProtectedPath && !verifyApiToken(req, url, serverToken)) {
        return sendJson(res, 401, { error: "Unauthorized: missing or invalid LoopCraft API token" });
      }

      if (req.method === "GET" && pathname === "/api/events") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-store",
          "Connection": "keep-alive"
        });
        res.write(`event: ready\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`);
        sseClients.add(res);
        req.on("close", () => sseClients.delete(res));
        res.on("close", () => sseClients.delete(res));
        return;
      }

      if (req.method === "GET" && pathname === "/api/probe") {
        return sendJson(res, 200, probeEnvironment());
      }

      if (req.method === "POST" && pathname === "/api/skills/preview") {
        const body = await readBody(req);
        const skills = computeSkillRecommendations({
          archetype: body.archetype || "fullstack",
          signals: Array.isArray(body.signals) ? body.signals : []
        });
        return sendJson(res, 200, { ok: true, skills });
      }

      if (req.method === "POST" && pathname === "/api/install/run") {
        const body = await readBody(req);
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-store",
          "Connection": "keep-alive"
        });
        const emit = (ev, data) => {
          try {
            res.write(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`);
          } catch {}
        };
        try {
          emit("step", { label: "1. Runtime & Subagents", status: "running", message: "Scaffolding ~/.loopcraft/ol & compiling 6 subagent specs…" });
          const rt = refreshOsRuntime({
            forceDefaults: true,
            withHooks: true,
            harnesses: Array.isArray(body.harnesses) ? body.harnesses : null,
            primaryHarness: typeof body.primary_harness === "string" ? body.primary_harness : null,
            customPaths: body.custom_paths && typeof body.custom_paths === "object" ? body.custom_paths : null
          });
          emit("step", { label: "1. Runtime & Subagents", status: "ok", message: `Compiled ${rt.compiled.count} agent specs (${rt.compiled.written.length} files written across ${rt.compiled.targets.join(", ")}).` });

          emit("step", { label: "2. Persona & Role", status: "running", message: "Saving active persona role & work context…" });
          const archetype = body.archetype || "fullstack";
          const workMode = body.work_mode || "dayjob";
          const profile = body.profile || (workMode === "solo" ? "autonomous" : "governed");
          const catalogArch = (getCatalog("personas").archetypes || []).find(a => a.id === archetype);
          const defaultArchTitle = (catalogArch?.label || archetype).replace(/\s*\(.*\)$/, "").trim();
          const roleTitle = (body.role_title || "").trim() || defaultArchTitle;
          const isDefaultRole = roleTitle.toLowerCase() === defaultArchTitle.toLowerCase();
          const explicitRoleId = (body.role_id || "").trim() || (isDefaultRole ? `default-${archetype}` : undefined);
          const savedRole = upsertRole({
            id: explicitRoleId,
            title: roleTitle,
            archetype,
            work_mode: workMode,
            default_profile: profile,
            note: body.role_note || "",
            preferred_skills: Array.isArray(body.preferred_skills) ? body.preferred_skills : undefined,
            focus_areas: Array.isArray(body.focus_areas) ? body.focus_areas : undefined,
            governance_hint: body.governance_hint,
            subagent_framing: body.subagent_framing
          });
          emit("step", { label: "2. Persona & Role", status: "ok", message: `Active persona set to '${savedRole.title}' (${savedRole.id}, ${archetype}, ${workMode}).` });

          let finalEnclave = body.enclave || "default";
          emit("step", { label: "3. Workspace & Governance", status: "running", message: "Binding enclave workspace & governance guardrails…" });
          if (body.targetPath) {
            const encName = (body.enclave || path.basename(body.targetPath).toLowerCase().replace(/[^a-z0-9-]+/g, "-") || "default");
            const wsEntry = bindEnclave({
              name: encName,
              targetPath: body.targetPath,
              profile,
              scopes: Array.isArray(body.scopes) ? body.scopes : [],
              roleId: savedRole.id,
              vpnUrl: body.vpnUrl || ""
            });
            finalEnclave = wsEntry.enclave;
            emit("step", { label: "3. Workspace & Governance", status: "ok", message: `Bound '${wsEntry.enclave}' (${wsEntry.profile}) -> ${wsEntry.path}` });
          } else {
            emit("step", { label: "3. Workspace & Governance", status: "ok", message: `Initialized default enclave '${finalEnclave}' (${profile}).` });
          }

          emit("step", { label: "4. Skills & Security Audit", status: "running", message: "Verifying & installing selected skills…" });
          const selected = Array.isArray(body.selectedSkills) ? body.selectedSkills : [];
          const catalog = getCatalog("skills").skills || [];
          const installedSkills = [];
          if (!body.skipSkillInstall) {
            for (const skillId of selected) {
              const sk = catalog.find(s => s.id === skillId);
              if (!sk || sk.bundled) {
                installedSkills.push(skillId);
                continue;
              }
              emit("log", { message: `Installing & auditing '${skillId}'…` });
              try {
                const resSkill = installSkillSafely(skillId);
                if (resSkill.ok) {
                  installedSkills.push(skillId);
                  emit("log", { message: `  ✓ ${skillId} installed & audited.` });
                } else {
                  emit("log", { message: `  ⚠ ${skillId}: ${resSkill.error || "skipped"}` });
                }
              } catch (err) {
                emit("log", { message: `  ⚠ ${skillId} audit/install skipped: ${err.message}` });
              }
            }
          } else {
            emit("log", { message: "Skipped external skill installs (offline/test mode)." });
          }
          emit("step", { label: "4. Skills & Security Audit", status: "ok", message: `Verified ${installedSkills.length} active skill(s).` });

          const manifest = writeInstalledManifest({
            active_enclave: finalEnclave,
            skills_installed: installedSkills
          });
          emit("complete", { ok: true, enclave: finalEnclave, manifest, message: `Installation complete (v${manifest.version}). Ready to launch Control Plane.` });
          broadcastSse("state-changed", { source: "install", enclave: finalEnclave, ts: Date.now() });
        } catch (err) {
          emit("error", { ok: false, error: err.message, message: `Installation failed: ${err.message}` });
        } finally {
          res.end();
        }
        return;
      }

      if (req.method === "GET" && pathname === "/api/update/check") {
        const info = await checkForUpdates();
        return sendJson(res, 200, info);
      }

      if (req.method === "POST" && pathname === "/api/update/apply") {
        const body = await readBody(req);
        const result = await applyUpdate({ force: Boolean(body.force) });
        if (result.ok) {
          refreshOsRuntime({ upgrade: true, withHooks: true });
          writeInstalledManifest({ active_enclave: loadWorkspaces().workspaces?.[0]?.enclave || "default" });
          broadcastSse("state-changed", { source: "update", ts: Date.now() });
        }
        return sendJson(res, 200, result);
      }

      if (req.method === "POST" && pathname === "/api/roles/generate") {
        const body = await readBody(req);
        const role = generateRoleFromPrompt({ prompt: body.prompt, useLocalCli: Boolean(body.useLocalCli) });
        return sendJson(res, 200, { ok: true, role });
      }

      if (req.method === "GET" && pathname === "/api/state") {
        const cwdWs = resolveWorkspace(defaultCwd);
        const wsAll = loadWorkspaces().workspaces || [];
        const requestedEnc = url.searchParams.get("enclave");
        if (requestedEnc) assertSafePathSegment(requestedEnc, "enclave name");
        const activeEnclave = requestedEnc || (cwdWs.enclave !== "unbound" ? cwdWs.enclave : (wsAll[0]?.enclave || "default"));
        const ws = resolveEnclaveWorkspace(activeEnclave, defaultCwd);
        const matchedWs = wsAll.find(w => w.enclave === activeEnclave);
        const scanDir = ws.workspace_path || matchedWs?.path || defaultCwd;
        const scan = scanStackSignals(scanDir);
        const persona = getActivePersona();
        const skills = computeSkillRecommendations({
          archetype: persona.active.archetype,
          signals: scan.signals
        });

        const encDir = getEnclaveDir(activeEnclave);
        const brain = {
          decisions: fs.existsSync(path.join(encDir, "decisions.md")) ? fs.readFileSync(path.join(encDir, "decisions.md"), "utf8") : "",
          design: fs.existsSync(path.join(encDir, "design.md")) ? fs.readFileSync(path.join(encDir, "design.md"), "utf8") : "",
          glossary: fs.existsSync(path.join(encDir, "glossary.md")) ? fs.readFileSync(path.join(encDir, "glossary.md"), "utf8") : "",
          conventions: fs.existsSync(path.join(encDir, "conventions.md")) ? fs.readFileSync(path.join(encDir, "conventions.md"), "utf8") : "",
          history: listEnclaveHistory(activeEnclave, 15),
          handoff: loadLatestHandoff(activeEnclave)
        };

        return sendJson(res, 200, {
          version: getOsVersion(),
          installed: isInstalled(),
          active_enclave: activeEnclave,
          workspace: ws,
          workspaces: wsAll,
          persona,
          archetypes: getCatalog("personas").archetypes || [],
          candidates: discoverCandidateWorkspaces(),
          stack_signals: scan.signals,
          topology: scan.topology,
          skills,
          user_skills: listUserSkills(),
          user_agents: loadUserAgents(),
          spend: getSpendStatus({ enclave: activeEnclave, repoDir: scanDir }),
          rates: loadRatesConfig(),
          board: getBoard(activeEnclave),
          tickets: listTickets(activeEnclave),
          goals: listGoals(),
          goals_summary: computeGoalsSummary(listGoals()),
          brain,
          dashboard: computeDashboardMetrics(activeEnclave),
          doctor: getDoctorSummary()
        });
      }

      if (req.method === "GET" && pathname === "/api/dashboard") {
        const cwdWs = resolveWorkspace(defaultCwd);
        const wsAll = loadWorkspaces().workspaces || [];
        const requestedEnc = url.searchParams.get("enclave");
        if (requestedEnc) assertSafePathSegment(requestedEnc, "enclave name");
        if (requestedEnc) assertSafePathSegment(requestedEnc, "enclave name");
        const activeEnclave = requestedEnc || (cwdWs.enclave !== "unbound" ? cwdWs.enclave : (wsAll[0]?.enclave || "default"));
        const minAge = url.searchParams.get("minAgeDays");
        const staleDays = url.searchParams.get("staleDays");
        const metrics = computeDashboardMetrics(activeEnclave, {
          force: url.searchParams.get("refresh") === "1",
          minAgeDays: minAge !== null ? Number(minAge) : undefined,
          staleDays: staleDays !== null ? Number(staleDays) : undefined
        });
        return sendJson(res, 200, metrics);
      }

      if (req.method === "GET" && pathname === "/api/sessions") {
        const enc = url.searchParams.get("enclave") || "";
        const limit = Number(url.searchParams.get("limit") || 20);
        return sendJson(res, 200, { ok: true, sessions: listSessions({ enclave: enc, limit }) });
      }

      if (req.method === "POST" && pathname === "/api/telemetry/event") {
        const body = await readBody(req);
        const result = recordTelemetryEvent({ caller_hint: "ui", ...body });
        broadcastSse("state-changed", { source: "telemetry", enclave: result.event.enclave, ts: Date.now() });
        return sendJson(res, 201, { ok: true, ...result });
      }

      if (req.method === "POST" && pathname.startsWith("/api/sessions/") && pathname.endsWith("/promote")) {
        const sessionId = decodeURIComponent(pathname.slice("/api/sessions/".length, -"/promote".length));
        const body = await readBody(req);
        const result = promoteSessionToTicket(sessionId, body);
        broadcastSse("state-changed", { source: "session-promote", enclave: result.ticket.enclave, id: result.ticket.id, ts: Date.now() });
        return sendJson(res, result.already_promoted ? 200 : 201, { ok: true, ...result });
      }

      if (req.method === "POST" && pathname === "/api/intake") {
        const body = await readBody(req);
        const result = smartIntakeTicket(body.text || body.prompt || "", {
          enclave: body.enclave || "",
          defaultHarness: body.harness || "",
          initiatedBy: body.initiated_by || "ui"
        });
        broadcastSse("state-changed", { source: "intake", enclave: result.ticket.enclave, id: result.ticket.id, ts: Date.now() });
        return sendJson(res, 201, { ok: true, ...result });
      }

      if (req.method === "POST" && pathname === "/api/nudges/create-ticket") {
        const body = await readBody(req);
        const enc = body.enclave || "default";
        const repo = String(body.repo || enc).trim();
        const title = String(body.title || `Ship & close remaining work in ${repo}`).trim();
        const board = getBoard(enc);
        const targetCol = board.columns.find(c => c.stage === "ready") || board.columns.find(c => c.stage === "backlog") || board.columns[0];
        const reason = String(body.reason || "Stalled project nudge triggered from Mission Control Dashboard.").trim();
        const initiator = body.initiated_by || "ui";
        const ticket = createTicket(enc, {
          title,
          description: `Created from Stalled-Project "Let's Get This Done" nudge for \`${repo}\`.\n\nSignal: ${reason}`,
          column: targetCol.id,
          priority: body.priority || "P2",
          type: "chore",
          harness: body.harness || "",
          initiated_by: initiator,
          repos: repo ? [repo] : [],
          acceptance: [
            `Audit remaining unshipped work in ${repo}`,
            "Ship or close out dangling tasks and record final verification"
          ]
        });
        recordTelemetryEvent({
          kind: "intake",
          enclave: enc,
          harness: body.harness || initiator,
          initiated_by: initiator,
          repo,
          summary: `Nudge ticket ${ticket.id}: ${ticket.title}`,
          ticket_id: ticket.id
        });
        broadcastSse("state-changed", { source: "nudge-ticket", enclave: enc, id: ticket.id, ts: Date.now() });
        return sendJson(res, 201, { ok: true, ticket });
      }

      if (req.method === "POST" && pathname === "/api/browse-folder") {
        const picked = await browseFolder();
        return sendJson(res, 200, picked);
      }

      if (req.method === "POST" && pathname === "/api/scan") {
        const body = await readBody(req);
        const target = canonicalPath(body.targetPath || "");
        if (!target || !fs.existsSync(target)) {
          return sendJson(res, 404, { error: "Folder not found on disk yet." });
        }
        return sendJson(res, 200, scanStackSignals(target));
      }

      if (pathname === "/api/persona") {
        const body = await readBody(req);
        if (req.method === "POST") {
          const role = upsertRole(body);
          broadcastSse("state-changed", { source: "persona", ts: Date.now() });
          return sendJson(res, 200, { ok: true, role, persona: getActivePersona() });
        }
        if (req.method === "PATCH") {
          const data = loadPersonas();
          if (body.active_role_id) {
            if (!data.roles.some(r => r.id === body.active_role_id)) {
              throw new Error(`Role '${body.active_role_id}' not found.`);
            }
            data.active_role_id = body.active_role_id;
          }
          savePersonas(data);
          broadcastSse("state-changed", { source: "persona", ts: Date.now() });
          return sendJson(res, 200, { ok: true, persona: getActivePersona() });
        }
        if (req.method === "DELETE") {
          const roleId = body.id || url.searchParams.get("id");
          if (!roleId) throw new Error("Role id is required.");
          const persona = deleteRole(roleId);
          broadcastSse("state-changed", { source: "persona", ts: Date.now() });
          return sendJson(res, 200, { ok: true, persona });
        }
      }

      if (req.method === "POST" && pathname === "/api/enclaves") {
        const body = await readBody(req);
        const entry = bindEnclave(body);
        broadcastSse("state-changed", { source: "enclave", enclave: entry.enclave, ts: Date.now() });
        return sendJson(res, 200, { ok: true, workspace: entry });
      }

      if (req.method === "POST" && pathname === "/api/skills/install") {
        const body = await readBody(req);
        const out = installSkillSafely(body.id);
        broadcastSse("state-changed", { source: "skills", id: body.id, ts: Date.now() });
        return sendJson(res, 200, out);
      }

      if (pathname === "/api/board/columns") {
        const body = await readBody(req);
        const enc = body.enclave || "default";
        if (req.method === "POST") {
          const board = addBoardColumn(enc, body);
          broadcastSse("state-changed", { source: "columns", enclave: enc, ts: Date.now() });
          return sendJson(res, 200, { ok: true, board });
        }
        if (req.method === "PATCH") {
          const board = renameBoardColumn(enc, body.id, body.title);
          broadcastSse("state-changed", { source: "columns", enclave: enc, ts: Date.now() });
          return sendJson(res, 200, { ok: true, board });
        }
        if (req.method === "DELETE") {
          const board = removeBoardColumn(enc, body.id);
          broadcastSse("state-changed", { source: "columns", enclave: enc, ts: Date.now() });
          return sendJson(res, 200, { ok: true, board });
        }
      }

      if (req.method === "POST" && pathname === "/api/tickets") {
        const body = await readBody(req);
        const enc = body.enclave || "default";
        const ticket = createTicket(enc, { ...body, initiated_by: body.initiated_by || "ui" });
        broadcastSse("state-changed", { source: "ticket", enclave: enc, id: ticket.id, ts: Date.now() });
        return sendJson(res, 201, { ok: true, ticket });
      }

      if (pathname.startsWith("/api/tickets/")) {
        const id = decodeURIComponent(pathname.slice("/api/tickets/".length));
        const body = await readBody(req);
        const enc = body.enclave || url.searchParams.get("enclave") || "default";
        if (req.method === "PATCH") {
          const ticket = updateTicket(enc, id, body);
          broadcastSse("state-changed", { source: "ticket", enclave: enc, id, ts: Date.now() });
          return sendJson(res, 200, { ok: true, ticket });
        }
        if (req.method === "DELETE") {
          const del = deleteTicket(enc, id);
          broadcastSse("state-changed", { source: "ticket", enclave: enc, id, ts: Date.now() });
          return sendJson(res, 200, { ok: true, ...del });
        }
      }

      if (pathname === "/api/handoff") {
        if (req.method === "GET") {
          const enc = assertSafePathSegment(url.searchParams.get("enclave") || "default", "enclave name");
          const handoff = loadLatestHandoff(enc);
          return sendJson(res, 200, { ok: true, enclave: enc, handoff });
        }
        if (req.method === "POST") {
          const body = await readBody(req);
          const enc = assertSafePathSegment(body.enclave || "default", "enclave name");
          const wsEnc = resolveEnclaveWorkspace(enc, defaultCwd);
          const handoff = generateHandoffSnapshot({
            enclave: enc,
            ticketId: body.ticket_id || "",
            repoDir: body.repo_dir || wsEnc.workspace_path || defaultCwd,
            sourceHarness: body.source_harness || "ui",
            note: body.note || "",
            blockers: Array.isArray(body.blockers) ? body.blockers : (body.blocker ? [body.blocker] : []),
            nextSteps: Array.isArray(body.next_steps) ? body.next_steps : (body.next ? [body.next] : []),
            exportSlug: body.export_slug || ""
          });
          broadcastSse("state-changed", { source: "handoff", enclave: enc, ts: Date.now() });
          return sendJson(res, 201, { ok: true, enclave: enc, handoff });
        }
      }

      if (req.method === "POST" && pathname === "/api/brain/remember") {
        const body = await readBody(req);
        const enc = assertSafePathSegment(body.enclave || "default", "enclave name");
        const out = rememberBrainFact({
          enclave: enc,
          tag: body.tag || "note",
          text: body.text || body.fact || "",
          sourceHarness: body.source_harness || "ui"
        });
        broadcastSse("state-changed", { source: "brain", enclave: enc, ts: Date.now() });
        return sendJson(res, 201, out);
      }

      if (req.method === "GET" && pathname === "/api/brain/search") {
        const enc = assertSafePathSegment(url.searchParams.get("enclave") || "default", "enclave name");
        const query = url.searchParams.get("q") || "";
        return sendJson(res, 200, searchBrainMemory({ enclave: enc, query }));
      }

      if (pathname === "/api/skills/library") {
        if (req.method === "GET") {
          return sendJson(res, 200, { ok: true, skills: listUserSkills() });
        }
        if (req.method === "POST") {
          const body = await readBody(req);
          const out = body.action === "toggle"
            ? toggleUserSkill({ name: body.name, harness: body.harness || "all", enabled: Boolean(body.enabled) })
            : addUserSkill({ name: body.name, content: body.content || "", description: body.description || "" });
          broadcastSse("state-changed", { source: "skills", ts: Date.now() });
          return sendJson(res, 200, out);
        }
      }

      if (pathname === "/api/agents/profiles") {
        if (req.method === "GET") {
          return sendJson(res, 200, { ok: true, agents: loadUserAgents() });
        }
        if (req.method === "POST") {
          const body = await readBody(req);
          const agent = createUserAgent(body);
          broadcastSse("state-changed", { source: "agents", ts: Date.now() });
          return sendJson(res, 201, { ok: true, agent });
        }
      }

      if (pathname === "/api/spend") {
        if (req.method === "GET") {
          const enc = assertSafePathSegment(url.searchParams.get("enclave") || "default", "enclave name");
          const wsEnc = resolveEnclaveWorkspace(enc, defaultCwd);
          return sendJson(res, 200, { ok: true, ...getSpendStatus({ enclave: enc, repoDir: wsEnc.workspace_path || defaultCwd }) });
        }
        if (req.method === "POST") {
          const body = await readBody(req);
          const enc = assertSafePathSegment(body.enclave || "default", "enclave name");
          if (body.action === "cap") {
            const budget = setEnclaveBudget({
              enclave: enc,
              cap_usd: body.cap_usd,
              department_caps: body.department_caps
            });
            broadcastSse("state-changed", { source: "spend", enclave: enc, ts: Date.now() });
            return sendJson(res, 200, { ok: true, budget });
          }
          const wsEnc = resolveEnclaveWorkspace(enc, defaultCwd);
          const entry = recordSpendEntry({
            enclave: enc,
            repoDir: wsEnc.workspace_path || defaultCwd,
            department: body.department || "orchestration",
            harness: body.harness || "ui",
            model: body.model || "",
            input_tokens: Number(body.input_tokens || 0),
            output_tokens: Number(body.output_tokens || 0),
            cache_read_tokens: Number(body.cache_read_tokens || 0),
            duration_ms: Number(body.duration_ms || 0),
            cost_usd: body.cost_usd !== undefined ? Number(body.cost_usd) : undefined,
            ticket_id: body.ticket_id || "",
            note: body.note || ""
          });
          broadcastSse("state-changed", { source: "spend", enclave: enc, ts: Date.now() });
          return sendJson(res, 201, { ok: true, entry });
        }
      }

      if (pathname === "/api/goals") {
        if (req.method === "GET") {
          const enc = url.searchParams.get("enclave") || "";
          const status = url.searchParams.get("status") || "";
          const goals = listGoals({ enclave: enc, status });
          return sendJson(res, 200, { ok: true, goals, summary: computeGoalsSummary(goals) });
        }
        if (req.method === "POST") {
          const body = await readBody(req);
          const goal = createGoal(body);
          broadcastSse("state-changed", { source: "goals", goal_id: goal.id, ts: Date.now() });
          return sendJson(res, 201, { ok: true, goal });
        }
      }

      if (pathname.startsWith("/api/goals/")) {
        const restParts = pathname.slice("/api/goals/".length).split("/").filter(Boolean);
        let goalId = "";
        try {
          goalId = assertSafePathSegment(decodeURIComponent(restParts[0] || ""), "goal id");
        } catch (err) {
          return sendJson(res, err.statusCode || 400, { error: err.message });
        }

        if (restParts.length === 1) {
          if (req.method === "GET") {
            const goal = getGoal(goalId);
            if (!goal) return sendJson(res, 404, { error: `Goal '${goalId}' not found.` });
            return sendJson(res, 200, { ok: true, goal });
          }
          if (req.method === "PATCH" || req.method === "PUT") {
            const body = await readBody(req);
            const goal = updateGoal(goalId, body);
            broadcastSse("state-changed", { source: "goals", goal_id: goal.id, ts: Date.now() });
            return sendJson(res, 200, { ok: true, goal });
          }
          if (req.method === "DELETE") {
            const removed = deleteGoal(goalId);
            broadcastSse("state-changed", { source: "goals", goal_id: goalId, ts: Date.now() });
            return sendJson(res, 200, { ok: true, removed });
          }
        }

        if (restParts.length === 2 && restParts[1] === "celebrate" && req.method === "POST") {
          const body = await readBody(req);
          const goal = markGoalCelebrated(goalId, {
            milestoneIds: Array.isArray(body.milestone_ids) ? body.milestone_ids : []
          });
          broadcastSse("state-changed", { source: "goals", goal_id: goal.id, ts: Date.now() });
          return sendJson(res, 200, { ok: true, goal });
        }

        if (restParts.length === 3 && restParts[1] === "discovery" && restParts[2] === "questions" && req.method === "GET") {
          const goal = getGoal(goalId);
          if (!goal) return sendJson(res, 404, { error: `Goal '${goalId}' not found.` });
          return sendJson(res, 200, { ok: true, goal_id: goal.id, ...buildDiscoveryQuestions(goal) });
        }

        if (restParts.length === 2 && restParts[1] === "discovery" && req.method === "POST") {
          const body = await readBody(req);
          const out = runGoalDiscovery(goalId, {
            answers: body.answers || {},
            useAi: body.use_ai !== false
          });
          broadcastSse("state-changed", { source: "goals", goal_id: goalId, ts: Date.now() });
          return sendJson(res, 200, { ok: true, ...out });
        }

        if (restParts.length === 3 && restParts[1] === "discovery" && restParts[2] === "apply" && req.method === "POST") {
          const body = await readBody(req);
          const out = applyDiscoveryToGoal(goalId, {
            selectedIndexes: Array.isArray(body.selected_indexes) ? body.selected_indexes : null,
            createTickets: Boolean(body.create_tickets),
            enclave: body.enclave || ""
          });
          broadcastSse("state-changed", { source: "goals", goal_id: goalId, ts: Date.now() });
          return sendJson(res, 200, { ok: true, ...out });
        }

        if (restParts.length === 3 && restParts[1] === "approval" && restParts[2] === "plan" && req.method === "GET") {
          const checkAuth = url.searchParams.get("check_auth") !== "0";
          const plan = buildApprovalPlan(goalId, { defaultCwd, checkAuth });
          return sendJson(res, 200, { ok: true, plan });
        }

        if (restParts.length === 2 && restParts[1] === "approve" && req.method === "POST") {
          const body = await readBody(req);
          const out = approveGoal(goalId, body);
          broadcastSse("state-changed", { source: "goals", goal_id: goalId, ts: Date.now() });
          return sendJson(res, 200, { ok: true, ...out });
        }

        if (restParts.length === 2 && restParts[1] === "run" && req.method === "POST") {
          const body = await readBody(req);
          const out = runGoal(goalId, {
            mode: body.mode || "",
            dryRun: Boolean(body.dry_run),
            harness: body.harness || "",
            notify: body.notify !== false
          });
          broadcastSse("state-changed", { source: "goals", goal_id: goalId, ts: Date.now() });
          return sendJson(res, 200, out);
        }

        if (restParts.length === 2 && restParts[1] === "milestones" && req.method === "POST") {
          const body = await readBody(req);
          const out = addGoalMilestone(goalId, body);
          broadcastSse("state-changed", { source: "goals", goal_id: goalId, ts: Date.now() });
          return sendJson(res, 201, { ok: true, ...out });
        }

        if (restParts.length === 3 && restParts[1] === "milestones") {
          const msId = assertSafePathSegment(decodeURIComponent(restParts[2] || ""), "milestone id");
          if (req.method === "PATCH" || req.method === "PUT") {
            const body = await readBody(req);
            const out = updateGoalMilestone(goalId, msId, body);
            broadcastSse("state-changed", { source: "goals", goal_id: goalId, ts: Date.now() });
            return sendJson(res, 200, { ok: true, ...out });
          }
          if (req.method === "DELETE") {
            const out = deleteGoalMilestone(goalId, msId);
            broadcastSse("state-changed", { source: "goals", goal_id: goalId, ts: Date.now() });
            return sendJson(res, 200, { ok: true, ...out });
          }
        }
      }

      if (req.method === "POST" && pathname.startsWith("/api/brain/") && pathname.endsWith("/distill")) {
        const enc = decodeURIComponent(pathname.slice("/api/brain/".length, -"/distill".length));
        const wsEnc = resolveEnclaveWorkspace(enc, defaultCwd);
        const out = distillEnclaveBrain({ enclave: enc, repoDir: wsEnc.workspace_path || defaultCwd });
        broadcastSse("state-changed", { source: "brain", enclave: enc, ts: Date.now() });
        return sendJson(res, 200, { ok: true, ...out });
      }

      if (req.method === "POST" && pathname.startsWith("/api/brain/")) {
        const enc = decodeURIComponent(pathname.slice("/api/brain/".length));
        const body = await readBody(req);
        const dir = getEnclaveDir(enc);
        fs.mkdirSync(dir, { recursive: true });
        if (typeof body.decisions === "string") fs.writeFileSync(path.join(dir, "decisions.md"), body.decisions, "utf8");
        if (typeof body.design === "string") fs.writeFileSync(path.join(dir, "design.md"), body.design, "utf8");
        if (typeof body.glossary === "string") fs.writeFileSync(path.join(dir, "glossary.md"), body.glossary, "utf8");
        if (typeof body.conventions === "string") fs.writeFileSync(path.join(dir, "conventions.md"), body.conventions, "utf8");
        broadcastSse("state-changed", { source: "brain", enclave: enc, ts: Date.now() });
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === "GET" && pathname.startsWith("/proof/")) {
        const parts = pathname.slice("/proof/".length).split("/");
        let encRaw = "";
        let slugRaw = "";
        let decodedRelParts = [];
        try {
          encRaw = decodeURIComponent(parts[0] || "");
          slugRaw = decodeURIComponent(parts[1] || "");
          decodedRelParts = parts.slice(2).map(p => decodeURIComponent(p));
        } catch {
          return sendJson(res, 400, { error: "Malformed proof URL encoding." });
        }
        const enc = assertSafePathSegment(encRaw, "enclave name");
        const slug = assertSafePathSegment(slugRaw, "proof slug");
        const cleanParts = decodedRelParts.filter(Boolean);
        if (cleanParts.some(p => p === "." || p === ".." || p.includes("/") || p.includes("\\") || p.includes("\0"))) {
          return sendJson(res, 400, { error: "Invalid proof artifact path." });
        }
        const fileRel = cleanParts.join(path.sep) || "index.html";
        const ws = (loadWorkspaces().workspaces || []).find(w => w.enclave === enc);
        const baseRepo = ws?.path || defaultCwd;
        const artifactsRoot = canonicalPath(path.join(baseRepo, ".loop", "artifacts"));
        const proofBase = canonicalPath(path.join(artifactsRoot, `proof-${slug}`));
        if (!proofBase.startsWith(artifactsRoot + path.sep)) {
          return sendJson(res, 403, { error: "Forbidden proof root." });
        }
        const targetFile = canonicalPath(path.join(proofBase, fileRel));
        if (!targetFile.startsWith(proofBase + path.sep) || !fs.existsSync(targetFile) || !fs.statSync(targetFile).isFile()) {
          res.writeHead(404, { "Content-Type": "text/plain" });
          res.end("Proof artifact not found.");
          return;
        }
        const realBase = fs.realpathSync(proofBase);
        const realTarget = fs.realpathSync(targetFile);
        if (!realTarget.startsWith(realBase + path.sep)) {
          res.writeHead(403, { "Content-Type": "text/plain" });
          res.end("Forbidden: symlink escape rejected.");
          return;
        }
        const ext = path.extname(realTarget).toLowerCase();
        const mime = ext === ".html" ? "text/html; charset=utf-8"
          : ext === ".png" ? "image/png"
          : ext === ".jpg" || ext === ".jpeg" ? "image/jpeg"
          : ext === ".json" ? "application/json"
          : "application/octet-stream";
        res.writeHead(200, { "Content-Type": mime });
        fs.createReadStream(realTarget).pipe(res);
        return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      sendJson(res, err.statusCode || 400, { error: err.message || String(err) });
    }
  });

  server.apiToken = serverToken;

  server.on("close", () => {
    clearTimeout(watchDebounce);
    clearInterval(keepalive);
    try { if (watcher) watcher.close(); } catch {}
    for (const client of sseClients) {
      try { client.end(); } catch {}
    }
    sseClients.clear();
  });

  return server;
}

export async function startControlPlane({ port = 4318, openBrowser = true, defaultCwd = process.cwd(), mode = "" } = {}) {
  const server = createControlPlaneServer({ defaultCwd });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : port;
  const suffix = mode ? `/?mode=${encodeURIComponent(mode)}` : "";
  const url = `http://127.0.0.1:${actualPort}${suffix}`;
  console.log(`🚀 LoopCraft OL v${getOsVersion()} Control Plane running at ${url} (Ctrl+C to stop)`);

  if (openBrowser) {
    const opener = process.platform === "darwin" ? "open" : (process.platform === "win32" ? "start" : "xdg-open");
    spawnSync(opener, [url], { stdio: "ignore" });
  }
  return { server, url, port: actualPort };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const portArg = process.argv.indexOf("--port");
  const port = portArg >= 0 ? Number(process.argv[portArg + 1]) : 4318;
  const noOpen = process.argv.includes("--no-open");
  await startControlPlane({ port, openBrowser: !noOpen });
}
