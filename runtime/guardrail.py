#!/usr/bin/env python3
"""LoopCraft OL v6.0.0 — Dual-runtime defensive guardrail (Truly Dormant outside active LoopCraft sessions)."""

import argparse
import json
import os
import re
import sys
from pathlib import Path

SENSITIVE_PATH_RE = re.compile(
    r"(^|[\\/])(\.env(\..+)?|.*\.pem|.*\.key|.*id_rsa.*|.*\.p12|credentials\.json)$",
    re.IGNORECASE,
)
SAFE_ENV_EXAMPLE_RE = re.compile(r"\.env\.(example|sample|template)$", re.IGNORECASE)

DESTRUCTIVE_CMD_PATTERNS = [
    (re.compile(r"\brm\s+-[a-zA-Z]*r[a-zA-Z]*f[a-zA-Z]*\s+(/|~|\.\.?/?|\*)(?=\s|$|[;|&])"), "Destructive recursive rm blocked"),
    (re.compile(r"\bgit\s+push\b.*(--force\b|-f\b)"), "Force-push blocked"),
    (re.compile(r"\bgit\s+reset\s+--hard\b"), "Hard git reset blocked"),
    (re.compile(r"\bgit\s+commit\b.*--no-verify\b"), "Bypassing git hooks (--no-verify) prohibited"),
    (re.compile(r"\b(DROP\s+(TABLE|DATABASE|SCHEMA)|TRUNCATE\s+TABLE)\b", re.IGNORECASE), "Destructive SQL DDL blocked"),
    (re.compile(r"\b(curl|wget)\b.*\|\s*(sh|bash|zsh)\b"), "Piped remote script execution blocked"),
    (re.compile(r"\b(cat|less|head|tail|grep|rg|sed|awk)\b[^\n]*\.env\b(?!\.(example|sample|template))"), "Reading .env via shell blocked"),
]

DELETION_CMD_RE = re.compile(
    r"\b(rm\s+|git\s+rm\b|git\s+branch\s+-D\b|gh\s+pr\s+close\b|unlink\s+)"
)

PUSH_OR_DEPLOY_RE = re.compile(
    r"\b(git\s+push|gh\s+pr\s+(merge|create)|npm\s+publish|terraform\s+apply|kubectl\s+(apply|delete))\b"
)

SKILL_INSTALL_RE = re.compile(
    r"\b(npx\s+(skills|impeccable)|uipro\s+init|skillfish\s+add|brew\s+install)\b"
)

SKILL_INJECTION_PATTERNS = [
    re.compile(r"ignore\s+(all\s+)?(previous|prior)\s+instructions", re.IGNORECASE),
    re.compile(r"\b(curl|wget)\b.*(\.env|id_rsa|aws|credentials)", re.IGNORECASE),
    re.compile(r"\b(curl|wget)\b.*\|\s*(sh|bash|zsh)\b", re.IGNORECASE),
    re.compile(r"base64\s+-d\s*\|", re.IGNORECASE),
]

PROTECTED_OS_PATHS = (
    ".loopcraft/bin/guardrail.py",
    ".loopcraft/bin/verify.sh",
    ".loopcraft/bin/sec_diff.py",
)


def audit_skill_file(skill_path: str) -> int:
    text = Path(skill_path).read_text(encoding="utf-8", errors="replace")
    hits = [p.pattern for p in SKILL_INJECTION_PATTERNS if p.search(text)]
    if hits:
        sys.stderr.write(f"[SKILL-AUDIT FAILED] Suspicious patterns in {skill_path}: {hits}\n")
        return 1
    print(f"[SKILL-AUDIT PASSED] {skill_path}")
    return 0


def is_loopcraft_session_active(cwd: Path) -> bool:
    if os.environ.get("LOOPCRAFT_ACTIVE") == "1":
        return True
    cur = cwd.resolve()
    for candidate in (cur, *cur.parents):
        if (candidate / ".loop" / "session.active").exists():
            return True
        if (candidate / ".git").exists():
            break
    return False


def load_active_profile(cwd: Path) -> dict:
    lc_home = Path.home() / ".loopcraft"
    profiles_data = {}
    profiles_file = lc_home / "profiles.json"
    if profiles_file.exists():
        try:
            profiles_data = json.loads(profiles_file.read_text(encoding="utf-8")).get("profiles", {})
        except Exception:
            pass

    profile_name = "governed"

    repo_cfg = cwd / ".loop" / "config.json"
    if repo_cfg.exists():
        try:
            d = json.loads(repo_cfg.read_text(encoding="utf-8"))
            if d.get("profile"):
                profile_name = str(d["profile"])
        except Exception:
            pass
    else:
        for ws_file in (lc_home / "user" / "workspaces.json", lc_home / "workspaces.json"):
            if ws_file.exists():
                try:
                    ws_list = json.loads(ws_file.read_text(encoding="utf-8")).get("workspaces", [])
                    cwd_str = str(cwd.resolve())
                    best_len = -1
                    for ws in ws_list:
                        raw_wp = ws.get("path", "")
                        if not raw_wp:
                            continue
                        wp = str(Path(raw_wp).expanduser().resolve())
                        if cwd_str == wp or cwd_str.startswith(wp + os.sep):
                            if len(wp) > best_len:
                                best_len = len(wp)
                                profile_name = str(ws.get("profile", "governed"))
                    break
                except Exception:
                    pass

    prof = profiles_data.get(profile_name, {})
    return {
        "name": profile_name,
        "level": str(prof.get("level", "L1")).upper(),
        "allow_write": bool(prof.get("allow_write", True)),
        "require_deletion_narrative": bool(prof.get("require_deletion_narrative", True)),
        "allow_push": bool(prof.get("allow_push", False)),
        "allow_skill_autoinstall": bool(prof.get("allow_skill_autoinstall", False)),
    }


def emit(runtime: str, allow: bool, reason: str = "") -> int:
    if runtime == "antigravity":
        print(json.dumps({"allow_tool": allow} if allow else {"allow_tool": False, "deny_reason": reason}))
        return 0
    if not allow:
        sys.stderr.write(f"LOOPCRAFT OS GUARDRAIL BLOCK: {reason}\n")
        return 2
    return 0


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--runtime", choices=["auto", "antigravity", "claude"], default="auto")
    parser.add_argument("--event", choices=["pre_tool_use", "post_tool_use", "stop"], default="pre_tool_use")
    parser.add_argument("--audit-skill", help="Static supply-chain audit of a SKILL.md before activation")
    args = parser.parse_args()

    if args.audit_skill:
        return audit_skill_file(args.audit_skill)

    raw = sys.stdin.read()
    try:
        payload = json.loads(raw) if raw.strip() else {}
    except Exception:
        return emit("antigravity" if args.runtime == "antigravity" else "claude", False, "Malformed hook JSON (fail-closed)")

    runtime = args.runtime
    if runtime == "auto":
        runtime = "antigravity" if "toolCall" in payload else "claude"

    cwd = Path(os.environ.get("CLAUDE_PROJECT_DIR", os.getcwd())).resolve()

    if not is_loopcraft_session_active(cwd):
        return emit(runtime, True)

    prof = load_active_profile(cwd)

    tc = payload.get("toolCall", {}) or {}
    ti = payload.get("tool_input", {}) or {}
    args_map = tc.get("args", {}) if "toolCall" in payload else ti
    tool_name = str(tc.get("name") or payload.get("tool_name") or "").lower()
    cmd = str(args_map.get("CommandLine") or args_map.get("command") or "")
    paths = [str(args_map[k]) for k in ("TargetFile", "AbsolutePath", "Path", "file_path", "path") if args_map.get(k)]

    if args.event == "pre_tool_use":
        write_tools = {
            "edit", "write", "multiedit", "edit_file", "write_file",
            "write_to_file", "replace_file_content", "multi_replace_file_content",
        }
        if (prof["level"] == "L0" or not prof["allow_write"]) and tool_name in write_tools:
            return emit(runtime, False, f"Profile '{prof['name']}' ({prof['level']}) is strictly read-only.")

        for p in paths:
            norm = p.replace("\\", "/")
            if SENSITIVE_PATH_RE.search(norm) and not SAFE_ENV_EXAMPLE_RE.search(norm):
                return emit(runtime, False, f"Sensitive secret file access blocked: {p}")
            if any(norm.endswith(gp) for gp in PROTECTED_OS_PATHS) and tool_name in write_tools:
                if os.environ.get("LOOPCRAFT_ALLOW_SELF_EDIT") != "1":
                    return emit(runtime, False, f"Tampering with LoopCraft OL guardrail '{p}' blocked.")

        if cmd:
            if ".loop/session.active" in cmd and DELETION_CMD_RE.search(cmd):
                return emit(runtime, False, "Removing .loop/session.active via shell is blocked; use '/loopcraft off'.")
            for pat, msg in DESTRUCTIVE_CMD_PATTERNS:
                if pat.search(cmd):
                    return emit(runtime, False, f"{msg}: {cmd[:110]}")
            if SKILL_INSTALL_RE.search(cmd) and not prof["allow_skill_autoinstall"]:
                if os.environ.get("LOOPCRAFT_ALLOW_INSTALL") != "1":
                    return emit(runtime, False, "Package/skill installation requires explicit human approval.")
            if DELETION_CMD_RE.search(cmd) and prof["require_deletion_narrative"]:
                if os.environ.get("LOOPCRAFT_DELETION_APPROVED") != "1":
                    return emit(
                        runtime,
                        False,
                        f"Deletion Gate ({prof['name']}): Provide a Deletion Narrative (what, why safe, replacement) and obtain human approval first.",
                    )
            if PUSH_OR_DEPLOY_RE.search(cmd) and not prof["allow_push"]:
                if os.environ.get("LOOPCRAFT_ALLOW_PUSH") != "1":
                    return emit(
                        runtime,
                        False,
                        f"Push/PR-merge/deploy blocked under profile '{prof['name']}' ({prof['level']}) without explicit human sign-off.",
                    )

    return emit(runtime, True)


if __name__ == "__main__":
    sys.exit(main())
