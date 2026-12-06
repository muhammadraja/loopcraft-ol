/**
 * LoopCraft OL — Headless CLI Runner with Delegated Local Auth
 * Invokes installed local agent CLIs directly via argument-array spawn (shell: false),
 * inheriting the user's existing CLI login/session with zero stored API keys or billing proxies.
 */

import { spawnSync } from "node:child_process";
import { HARNESS_SPECS, loadHarnessProfile, resolveBin } from "./store.mjs";

const HEADLESS_ARGS_BUILDERS = {
  claude: prompt => ["-p", prompt],
  gemini: prompt => ["-p", prompt],
  codex: prompt => ["exec", prompt]
};

const AUTH_ERROR_RE = /(not logged in|please (?:run|log\s*in)|login required|unauthenticated|unauthorized|authenticate|missing\s+(?:auth|api[_ ]?key)|invalid\s+api[_ ]?key)/i;

/**
 * Resolve binary and argument array for headless execution of an installed local agent CLI.
 */
export function buildHeadlessCommand(harnessId, prompt, { env = process.env, customBin } = {}) {
  const id = String(harnessId || "").trim().toLowerCase();
  const spec = HARNESS_SPECS[id];
  if (!spec) {
    throw new Error(`Unknown harness '${harnessId}'. Supported: ${Object.keys(HARNESS_SPECS).join(", ")}.`);
  }
  const argsBuilder = HEADLESS_ARGS_BUILDERS[id];
  if (!spec.headless_supported || !argsBuilder) {
    throw new Error(`${spec.name} does not support headless CLI execution via LoopCraft; use the ${spec.name} UI or delegate to a headless CLI (claude, gemini, codex).`);
  }
  const profile = loadHarnessProfile();
  const configuredBin = customBin || profile.custom_paths?.[id] || spec.bin;
  const binPath = resolveBin(configuredBin, env);
  if (!binPath) {
    throw new Error(`${spec.name} CLI binary ('${configuredBin}') not found on PATH. Install ${spec.name} and sign in via its own CLI (LoopCraft stores zero API keys).`);
  }
  return {
    harness: id,
    name: spec.name,
    bin: spec.bin,
    binPath,
    args: argsBuilder(String(prompt ?? "")),
    auth_mode: "delegated-cli"
  };
}

/**
 * Execute a prompt via the user's locally authenticated agent CLI using shell: false.
 */
export function runHeadlessHarness(harnessId, prompt, { cwd = process.cwd(), env = process.env, timeoutMs = 120000, customBin } = {}) {
  let cmd;
  try {
    cmd = buildHeadlessCommand(harnessId, prompt, { env, customBin });
  } catch (err) {
    return {
      ok: false,
      harness: String(harnessId || "").trim().toLowerCase(),
      bin_path: null,
      exit_code: 127,
      stdout: "",
      stderr: err.message,
      auth_mode: "delegated-cli",
      remediation: err.message
    };
  }

  const t0 = Date.now();
  const res = spawnSync(cmd.binPath, cmd.args, {
    cwd,
    env,
    encoding: "utf8",
    shell: false,
    timeout: timeoutMs
  });
  const durationMs = Date.now() - t0;

  const stdout = String(res.stdout || "");
  const stderr = res.error ? res.error.message : String(res.stderr || "");
  const exitCode = typeof res.status === "number" ? res.status : 1;
  const combined = `${stdout}\n${stderr}`;

  let usage = null;
  const trimmed = stdout.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const parsed = JSON.parse(trimmed);
      const u = parsed.usage || parsed;
      if (u && (u.input_tokens || u.output_tokens || u.cache_read_input_tokens || u.cache_read_tokens || parsed.total_cost_usd)) {
        usage = {
          model: String(parsed.model || u.model || ""),
          input_tokens: Number(u.input_tokens || u.prompt_tokens || 0) || 0,
          output_tokens: Number(u.output_tokens || u.completion_tokens || 0) || 0,
          cache_read_tokens: Number(u.cache_read_tokens || u.cache_read_input_tokens || 0) || 0,
          cost_usd: parsed.total_cost_usd !== undefined ? Number(parsed.total_cost_usd) : undefined
        };
      }
    } catch {}
  }

  let remediation = null;
  if (exitCode !== 0) {
    remediation = AUTH_ERROR_RE.test(combined)
      ? `${cmd.name} reported an authentication error. Run '${cmd.bin}' interactively once to authenticate your local CLI session; LoopCraft never stores API keys.`
      : `${cmd.name} exited with code ${exitCode}.`;
  }

  return {
    ok: exitCode === 0 && !res.error,
    harness: cmd.harness,
    bin_path: cmd.binPath,
    exit_code: exitCode,
    duration_ms: durationMs,
    usage,
    stdout,
    stderr,
    auth_mode: "delegated-cli",
    remediation
  };
}
