import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  HARNESS_SPECS,
  loadHarnessProfile,
  probeEnvironment,
  saveHarnessProfile
} from "../runtime/store.mjs";
import { compileAllAgents } from "../runtime/installer_core.mjs";
import { buildHeadlessCommand, runHeadlessHarness } from "../runtime/harness_runner.mjs";

function writeExec(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, { encoding: "utf8", mode: 0o755 });
  fs.chmodSync(filePath, 0o755);
}

test("LOO-102: harness probe, delegated headless execution, zero secret persistence, and selective compilation", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "loopcraft-harness-"));
  const fakeHome = path.join(tmpRoot, "home");
  const stubBin = path.join(tmpRoot, "bin");
  const origHome = process.env.HOME;

  try {
    process.env.HOME = fakeHome;
    fs.mkdirSync(path.join(fakeHome, ".agents"), { recursive: true });

    writeExec(
      path.join(stubBin, "claude"),
      `#!${process.execPath}
if (process.argv.includes("--version")) {
  console.log("claude 2.1.4");
  process.exit(0);
}
if (process.env.FORCE_UNAUTH === "1") {
  console.error("Error: Not logged in. Please run claude login");
  process.exit(1);
}
console.log(JSON.stringify({ argv: process.argv.slice(2) }));
`
    );

    writeExec(
      path.join(stubBin, "gemini"),
      `#!${process.execPath}
if (process.argv.includes("--version")) {
  console.log("gemini-cli 0.9.1");
  process.exit(0);
}
console.log(JSON.stringify({ argv: process.argv.slice(2) }));
`
    );

    // 1. Probe distinction: claude/gemini binaries resolved with versions, antigravity config-only, codex missing
    const probe = probeEnvironment({ HOME: fakeHome, PATH: stubBin, CLAUDECODE: "1" }, []);
    assert.equal(probe.auth_mode, "delegated-cli");
    assert.equal(probe.initiating_harness, "claude");

    const claudeRt = probe.runtimes.find(r => r.id === "claude");
    assert.equal(claudeRt.bin_found, true);
    assert.equal(claudeRt.bin_path, path.join(stubBin, "claude"));
    assert.equal(claudeRt.version, "claude 2.1.4");
    assert.equal(claudeRt.config_exists, false);
    assert.equal(claudeRt.ok, true);
    assert.equal(claudeRt.headless_supported, true);
    assert.equal(claudeRt.headless_cmd, HARNESS_SPECS.claude.headless_cmd);
    assert.equal(claudeRt.auth_mode, "delegated-cli");

    const geminiRt = probe.runtimes.find(r => r.id === "gemini");
    assert.equal(geminiRt.bin_found, true);
    assert.equal(geminiRt.version, "gemini-cli 0.9.1");

    const agyRt = probe.runtimes.find(r => r.id === "antigravity");
    assert.equal(agyRt.bin_found, false);
    assert.equal(agyRt.config_exists, true);
    assert.equal(agyRt.ok, true);
    assert.equal(agyRt.headless_supported, false);

    const codexRt = probe.runtimes.find(r => r.id === "codex");
    assert.equal(codexRt.bin_found, false);
    assert.equal(codexRt.config_exists, false);
    assert.equal(codexRt.ok, false);

    // 2. Shell-injection safe argument-array headless execution
    const pwnFile = path.join(tmpRoot, "pwned.txt");
    const dangerousPrompt = `hello; touch ${pwnFile} $(id)`;
    const cmd = buildHeadlessCommand("claude", dangerousPrompt, { env: { PATH: stubBin } });
    assert.deepEqual(cmd.args, ["-p", dangerousPrompt]);

    const resOk = runHeadlessHarness("claude", dangerousPrompt, { env: { PATH: stubBin } });
    assert.equal(resOk.ok, true);
    assert.equal(resOk.exit_code, 0);
    assert.equal(resOk.auth_mode, "delegated-cli");
    assert.equal(resOk.remediation, null);
    assert.equal(fs.existsSync(pwnFile), false, "shell metacharacters must never be executed");
    assert.deepEqual(JSON.parse(resOk.stdout).argv, ["-p", dangerousPrompt]);

    // 3. Missing CLI, unauthenticated CLI, and non-headless IDE diagnostics
    const resMissing = runHeadlessHarness("codex", "check", { env: { PATH: stubBin } });
    assert.equal(resMissing.ok, false);
    assert.equal(resMissing.exit_code, 127);
    assert.match(resMissing.remediation, /not found on PATH/i);

    const resUnauth = runHeadlessHarness("claude", "check", { env: { PATH: stubBin, FORCE_UNAUTH: "1" } });
    assert.equal(resUnauth.ok, false);
    assert.equal(resUnauth.exit_code, 1);
    assert.match(resUnauth.remediation, /authenticate your local CLI session/i);
    assert.match(resUnauth.remediation, /never stores API keys/i);

    assert.throws(() => buildHeadlessCommand("antigravity", "hi", { env: { PATH: stubBin } }), /does not support headless CLI execution/i);

    // 4. Zero secret/billing keys persisted in profile.json
    const saved = saveHarnessProfile({
      primary_harness: "claude",
      enabled_harnesses: ["claude", "gemini"],
      api_key: "sk-ant-should-never-be-saved",
      token: "gho-secret-nope",
      secret: "topsecret",
      billing: { tier: "custom" }
    });
    assert.equal(saved.primary_harness, "claude");
    assert.deepEqual(saved.enabled_harnesses, ["claude", "gemini"]);
    assert.equal(saved.auth_mode, "delegated-cli");

    const profilePath = path.join(fakeHome, ".loopcraft", "user", "profile.json");
    const rawProfile = fs.readFileSync(profilePath, "utf8");
    assert.equal(rawProfile.includes("sk-ant-should-never-be-saved"), false);
    assert.equal(rawProfile.includes("gho-secret-nope"), false);
    assert.equal(rawProfile.includes("topsecret"), false);
    assert.equal(rawProfile.includes("billing"), false);
    assert.equal(loadHarnessProfile().primary_harness, "claude");

    // 5. Selective vs "all" agent compilation
    const selective = compileAllAgents(["claude"]);
    assert.deepEqual(selective.targets, ["claude"]);
    assert.equal(fs.existsSync(path.join(fakeHome, ".claude", "agents", "loopcraft-reviewer.md")), true);
    assert.equal(fs.existsSync(path.join(fakeHome, ".codex", "agents", "loopcraft-reviewer.toml")), false);

    const full = compileAllAgents("all");
    assert.deepEqual(full.targets, ["claude", "gemini", "antigravity", "codex"]);
    assert.equal(fs.existsSync(path.join(fakeHome, ".codex", "agents", "loopcraft-reviewer.toml")), true);
  } finally {
    process.env.HOME = origHome;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
