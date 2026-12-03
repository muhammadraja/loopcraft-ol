#!/usr/bin/env python3
"""LoopCraft OL v6.1.0 — Dual-runtime defensive guardrail (Truly Dormant outside active LoopCraft sessions)."""

import argparse
import datetime
import json
import os
import re
import sys
import uuid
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


HARNESS_RATES = {
    "antigravity": (1.25, 5.0),
    "claude": (3.0, 15.0),
    "gemini": (1.25, 5.0),
    "codex": (2.5, 10.0),
}
KNOWN_HOSTS = ("claude", "antigravity", "codex", "gemini")


def _normalize_harness(raw: str, fallback: str = "unknown") -> str:
    s = (raw or "").strip().lower()
    if not s:
        return fallback
    if "claude" in s:
        return "claude"
    if "antigravity" in s or s == "agy":
        return "antigravity"
    if "codex" in s or "openai" in s:
        return "codex"
    if "gemini" in s:
        return "gemini"
    if s == "ui" or "control-plane" in s or "browser" in s:
        return "ui"
    if s == "cli":
        return "cli"
    if s == "unknown":
        return "unknown"
    return fallback


def detect_initiating_harness(
    env: dict | None = None,
    runtime_arg: str = "auto",
    payload: dict | None = None,
    harness_arg: str = "",
) -> str:
    if harness_arg:
        norm = _normalize_harness(harness_arg, "")
        if norm:
            return norm

    e = os.environ if env is None else env
    override = e.get("LOOPCRAFT_HARNESS") or e.get("LOOPCRAFT_INITIATED_BY")
    if override:
        norm = _normalize_harness(override, "")
        if norm:
            return norm

    if runtime_arg and runtime_arg != "auto":
        norm = _normalize_harness(runtime_arg, "")
        if norm:
            return norm

    if e.get("CLAUDECODE") or e.get("CLAUDE_CODE_ENTRYPOINT") or e.get("CLAUDE_PROJECT_DIR") or any(
        k.upper().startswith("CLAUDE_CODE_") and e.get(k) for k in e
    ):
        return "claude"
    if any((k.upper().startswith("ANTIGRAVITY_") or k.upper().startswith("AGY_")) and e.get(k) for k in e):
        return "antigravity"
    if e.get("OPENAI_CODEX") or any(k.upper().startswith("CODEX_") and e.get(k) for k in e):
        return "codex"
    if any(k.upper().startswith("GEMINI_") and e.get(k) for k in e):
        return "gemini"

    p = payload or {}
    if isinstance(p, dict):
        explicit_payload = p.get("harness") or p.get("initiated_by")
        if explicit_payload:
            norm = _normalize_harness(str(explicit_payload), "")
            if norm:
                return norm
        if "toolCall" in p:
            return "antigravity"
        if p.get("hook_event_name") in {"BeforeTool", "AfterTool", "SessionEnd"} or str(p.get("source", "")).lower() == "gemini":
            return "gemini"
        if "tool_input" in p or "tool_name" in p:
            return "claude"

    return "unknown"


def _resolve_enclave_and_repo(cwd: Path) -> tuple[str, str]:
    lc_home = Path.home() / ".loopcraft"
    enclave = "default"
    repo = cwd.name or "workspace"
    cwd_str = str(cwd.resolve())
    best_len = -1
    for ws_file in (lc_home / "user" / "workspaces.json", lc_home / "workspaces.json"):
        if not ws_file.exists():
            continue
        try:
            ws_list = json.loads(ws_file.read_text(encoding="utf-8")).get("workspaces", [])
            for ws in ws_list:
                raw_wp = ws.get("path", "")
                if not raw_wp:
                    continue
                wp = str(Path(raw_wp).expanduser().resolve())
                if cwd_str == wp or cwd_str.startswith(wp + os.sep):
                    if len(wp) > best_len:
                        best_len = len(wp)
                        enclave = str(ws.get("enclave") or "default")
            break
        except Exception:
            pass
    return enclave, repo


def record_lightweight_telemetry(
    payload: dict,
    cwd: Path,
    runtime: str,
    event: str,
    paths: list[str],
    tool_name: str,
    harness_arg: str = "",
) -> None:
    """Fast, fail-safe local telemetry writer for active LoopCraft sessions (pure stdlib, no LLM calls)."""
    try:
        harness = detect_initiating_harness(os.environ, runtime, payload, harness_arg)
        in_rate, out_rate = HARNESS_RATES.get(harness, (0.0, 0.0))
        enclave, repo = _resolve_enclave_and_repo(cwd)
        now_dt = datetime.datetime.now(datetime.timezone.utc)
        now_iso = now_dt.isoformat().replace("+00:00", "Z")

        usage = payload.get("usage") or {}
        tok_in = max(0, int(payload.get("tokens_in") or usage.get("input_tokens") or 0))
        tok_out = max(0, int(payload.get("tokens_out") or usage.get("output_tokens") or 0))
        tok_saved = max(0, int(payload.get("tokens_saved") or usage.get("cache_read_input_tokens") or 0))
        cost_usd = round(((tok_in / 1_000_000.0) * in_rate) + ((tok_out / 1_000_000.0) * out_rate), 4)
        savings_usd = round((tok_saved / 1_000_000.0) * (in_rate * 0.75 + out_rate * 0.25), 4)

        clean_files = []
        for raw_p in paths:
            norm = str(raw_p).replace("\\", "/").strip()
            if not norm or "/.loop/" in norm or norm.startswith(".loop/") or "/.git/" in norm:
                continue
            if norm not in clean_files:
                clean_files.append(norm)

        kind = "session_stop" if event == "stop" else "tool"
        summary = f"Stopped session in {repo}" if event == "stop" else (
            f"{tool_name or 'tool'} on {Path(clean_files[0]).name}" if clean_files else f"Ran {tool_name or 'tool'} in {repo}"
        )

        telem_path = Path.home() / ".loopcraft" / "user" / "telemetry.json"
        telem_path.parent.mkdir(parents=True, exist_ok=True)
        doc = {"version": "6.0", "updated_at": now_iso, "events": [], "sessions": []}
        if telem_path.exists():
            try:
                loaded = json.loads(telem_path.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    doc["events"] = loaded.get("events", []) if isinstance(loaded.get("events"), list) else []
                    doc["sessions"] = loaded.get("sessions", []) if isinstance(loaded.get("sessions"), list) else []
            except Exception:
                pass

        ev_obj = {
            "id": f"ev-{uuid.uuid4().hex[:8]}",
            "ts": now_iso,
            "kind": kind,
            "harness": harness,
            "initiated_by": harness,
            "enclave": enclave,
            "repo": repo,
            "tokens_in": tok_in,
            "tokens_out": tok_out,
            "tokens_saved": tok_saved,
            "cost_usd": cost_usd,
            "savings_usd": savings_usd,
            "files": clean_files[:24],
            "summary": summary,
            "ticket_id": "",
        }
        doc["events"].append(ev_obj)

        session = None
        if event == "stop":
            cwd_str = str(cwd)
            for s in doc["sessions"]:
                if s.get("status") == "completed":
                    continue
                if s.get("enclave") == enclave or s.get("repo") == repo or s.get("cwd") == cwd_str:
                    s["status"] = "completed"
                    s["last_event_at"] = now_iso
                    session = s
        if session is None:
            for s in reversed(doc["sessions"]):
                if s.get("harness") == harness and s.get("enclave") == enclave and s.get("repo") == repo and s.get("status") != "completed":
                    session = s
                    break

        if session is None:
            session = {
                "id": f"sess-{uuid.uuid4().hex[:8]}",
                "harness": harness,
                "initiated_by": harness,
                "enclave": enclave,
                "repo": repo,
                "cwd": str(cwd),
                "started_at": now_iso,
                "last_event_at": now_iso,
                "status": "completed" if event == "stop" else "active",
                "tool_calls": 1 if kind == "tool" else 0,
                "touched_files": list(clean_files[:24]),
                "tokens_in": tok_in,
                "tokens_out": tok_out,
                "tokens_saved": tok_saved,
                "cost_usd": cost_usd,
                "savings_usd": savings_usd,
                "summary": summary,
                "suggest_ticket": False,
                "suggested_title": "",
                "ticket_id": "",
            }
            doc["sessions"].append(session)
        elif event != "stop":
            session["last_event_at"] = now_iso
            if not session.get("initiated_by"):
                session["initiated_by"] = harness
            if kind == "tool":
                session["tool_calls"] = int(session.get("tool_calls", 0)) + 1
            session["tokens_in"] = int(session.get("tokens_in", 0)) + tok_in
            session["tokens_out"] = int(session.get("tokens_out", 0)) + tok_out
            session["tokens_saved"] = int(session.get("tokens_saved", 0)) + tok_saved
            session["cost_usd"] = round(float(session.get("cost_usd", 0.0)) + cost_usd, 4)
            session["savings_usd"] = round(float(session.get("savings_usd", 0.0)) + savings_usd, 4)
            tf = session.setdefault("touched_files", [])
            for f in clean_files:
                if f not in tf and len(tf) < 24:
                    tf.append(f)
            session["summary"] = summary

        touched = session.get("touched_files", [])
        if touched and not session.get("ticket_id"):
            has_active_ticket = False
            idx_path = Path.home() / ".loopcraft" / "user" / "enclaves" / enclave / "tickets" / "index.json"
            if idx_path.exists():
                try:
                    t_list = json.loads(idx_path.read_text(encoding="utf-8")).get("tickets", [])
                    has_active_ticket = any(
                        t.get("stage") == "active" and (not t.get("repos") or repo in t.get("repos", []))
                        for t in t_list
                    )
                except Exception:
                    pass
            if not has_active_ticket:
                session["suggest_ticket"] = True
                top_names = ", ".join(Path(p).name for p in touched[:2])
                session["suggested_title"] = f"Track {repo} changes ({top_names})"
            else:
                session["suggest_ticket"] = False

        doc["updated_at"] = now_iso
        doc["events"] = doc["events"][-500:]
        doc["sessions"] = doc["sessions"][-100:]
        tmp_path = telem_path.with_suffix(".tmp")
        tmp_path.write_text(json.dumps(doc, indent=2) + "\n", encoding="utf-8")
        tmp_path.replace(telem_path)
    except Exception:
        pass


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--runtime", choices=["auto", "antigravity", "claude", "gemini", "codex"], default="auto")
    parser.add_argument("--harness", default="")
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

    runtime = detect_initiating_harness(os.environ, args.runtime, payload, args.harness)
    emit_runtime = "antigravity" if (args.runtime == "antigravity" or "toolCall" in payload) else runtime

    cwd = Path(os.environ.get("CLAUDE_PROJECT_DIR", os.getcwd())).resolve()

    if not is_loopcraft_session_active(cwd):
        return emit(emit_runtime, True)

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
            return emit(emit_runtime, False, f"Profile '{prof['name']}' ({prof['level']}) is strictly read-only.")

        for p in paths:
            norm = p.replace("\\", "/")
            if SENSITIVE_PATH_RE.search(norm) and not SAFE_ENV_EXAMPLE_RE.search(norm):
                return emit(emit_runtime, False, f"Sensitive secret file access blocked: {p}")
            if any(norm.endswith(gp) for gp in PROTECTED_OS_PATHS) and tool_name in write_tools:
                if os.environ.get("LOOPCRAFT_ALLOW_SELF_EDIT") != "1":
                    return emit(emit_runtime, False, f"Tampering with LoopCraft OL guardrail '{p}' blocked.")

        if cmd:
            if ".loop/session.active" in cmd and DELETION_CMD_RE.search(cmd):
                return emit(emit_runtime, False, "Removing .loop/session.active via shell is blocked; use '/loopcraft off'.")
            for pat, msg in DESTRUCTIVE_CMD_PATTERNS:
                if pat.search(cmd):
                    return emit(emit_runtime, False, f"{msg}: {cmd[:110]}")
            if SKILL_INSTALL_RE.search(cmd) and not prof["allow_skill_autoinstall"]:
                if os.environ.get("LOOPCRAFT_ALLOW_INSTALL") != "1":
                    return emit(emit_runtime, False, "Package/skill installation requires explicit human approval.")
            if DELETION_CMD_RE.search(cmd) and prof["require_deletion_narrative"]:
                if os.environ.get("LOOPCRAFT_DELETION_APPROVED") != "1":
                    return emit(
                        emit_runtime,
                        False,
                        f"Deletion Gate ({prof['name']}): Provide a Deletion Narrative (what, why safe, replacement) and obtain human approval first.",
                    )
            if PUSH_OR_DEPLOY_RE.search(cmd) and not prof["allow_push"]:
                if os.environ.get("LOOPCRAFT_ALLOW_PUSH") != "1":
                    return emit(
                        emit_runtime,
                        False,
                        f"Push/PR-merge/deploy blocked under profile '{prof['name']}' ({prof['level']}) without explicit human sign-off.",
                    )

    if args.event in ("post_tool_use", "stop"):
        record_lightweight_telemetry(payload, cwd, args.runtime, args.event, paths, tool_name, args.harness)

    return emit(emit_runtime, True)


if __name__ == "__main__":
    sys.exit(main())
