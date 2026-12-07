#!/usr/bin/env python3
"""LoopCraft OL v6.1.0 — Zero-dependency interactive static HTML Proof Viewer."""

import argparse
import html
import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path


CHANNEL_FILES = {
    "unit": "unit.log",
    "integration": "integration.log",
    "cli": "cli.log",
    "curl": "curl.txt",
    "django": "django.log",
}


def redact_secrets(text: str) -> str:
    s = str(text or "")
    s = re.sub(r"-----BEGIN [A-Z0-9 ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]+PRIVATE KEY-----", "[REDACTED_PEM]", s)
    s = re.sub(r"\bBearer\s+[A-Za-z0-9._\-+/=]{8,}", "Bearer [REDACTED]", s, flags=re.IGNORECASE)
    s = re.sub(r"\b(sk_(?:live|test)_[A-Za-z0-9]{6,}|ghp_[A-Za-z0-9]{10,}|r8_[A-Za-z0-9]{10,}|AIza[A-Za-z0-9_\-]{12,}|AKIA[0-9A-Z]{16})\b", "[REDACTED]", s)
    s = re.sub(r"([A-Za-z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|AUTH)[A-Za-z0-9_]*\s*=\s*)([^\s\"']{6,})", r"\1[REDACTED]", s, flags=re.IGNORECASE)
    return s


def find_ticket_record(root: Path, ticket_id: str, explicit_enclave: str) -> dict | None:
    if not ticket_id:
        return None
    user_dir = Path.home() / ".loopcraft" / "user"
    ws_doc = read_json(user_dir / "workspaces.json", {"workspaces": []})
    enclave = explicit_enclave
    if not enclave:
        root_res = str(root.resolve())
        for ws in ws_doc.get("workspaces", []):
            if str(Path(ws.get("path", "")).resolve()) == root_res:
                enclave = ws.get("enclave", "")
                break
        if not enclave:
            enclave = "default"
    idx = read_json(user_dir / "enclaves" / enclave / "tickets" / "index.json", {"tickets": []})
    for t in idx.get("tickets", []):
        if str(t.get("id", "")).upper() == ticket_id.upper():
            return t
    return None


def verify_proof_channels(proof_dir: Path, required_channels: list[str]) -> dict:
    status = {}
    missing = []
    snippets = []
    for fname in set(CHANNEL_FILES.values()):
        fpath = proof_dir / fname
        if fpath.exists():
            scrubbed = redact_secrets(fpath.read_text(encoding="utf-8", errors="replace"))
            fpath.write_text(scrubbed, encoding="utf-8")

    shots = sorted([p.name for p in proof_dir.glob("*.png")] + [p.name for p in proof_dir.glob("*.jpg")] + [p.name for p in proof_dir.glob("*.webp")])
    for ch in required_channels:
        key = str(ch or "").strip().lower()
        if not key:
            continue
        if key == "ui_screenshot":
            ok = len(shots) > 0
            status[key] = {"ok": ok, "files": shots}
            if not ok:
                missing.append(key)
        elif key in CHANNEL_FILES:
            fname = CHANNEL_FILES[key]
            fpath = proof_dir / fname
            ok = fpath.exists() and fpath.stat().st_size > 0
            status[key] = {"ok": ok, "file": fname}
            if ok:
                txt = redact_secrets(fpath.read_text(encoding="utf-8", errors="replace"))
                snippets.append(f"<h4>{html.escape(key)} ({html.escape(fname)})</h4><pre>{html.escape(txt[:2000])}</pre>")
            else:
                missing.append(key)
    return {
        "proof_channels": [str(c).strip().lower() for c in required_channels if str(c).strip()],
        "proof_channels_status": status,
        "proof_channels_ok": len(missing) == 0,
        "missing_channels": missing,
        "snippets_html": "".join(snippets),
    }


def read_json(path: Path, default):
    if path.exists():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            pass
    return default


def write_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def render_ticket_markdown(ticket: dict) -> str:
    acc = ticket.get("acceptance") or []
    acc_lines = [f"- [ ] {a}" for a in acc] if acc else ["- [ ] Deterministic verify.sh passes (exit 0)"]
    return "\n".join([
        "---",
        f"id: {ticket.get('id', '')}",
        f"title: {json.dumps(ticket.get('title', ''))}",
        f"column: {ticket.get('column', '')}",
        f"stage: {ticket.get('stage', '')}",
        f"priority: {ticket.get('priority', 'P2')}",
        f"type: {ticket.get('type', 'feature')}",
        f"external_ref: {json.dumps(ticket.get('external_ref', ''))}",
        f"repos: {json.dumps(ticket.get('repos', []))}",
        f"worktree: {json.dumps(ticket.get('worktree', ''))}",
        f"harness: {json.dumps(ticket.get('harness', ''))}",
        f"proof_slug: {json.dumps(ticket.get('proof_slug', ''))}",
        f"created_at: {ticket.get('created_at', '')}",
        f"updated_at: {ticket.get('updated_at', '')}",
        "---",
        "",
        "## Problem / Goal",
        ticket.get("description") or "_Describe the desired outcome and constraints._",
        "",
        "## Acceptance Criteria",
        *acc_lines,
        ""
    ])


def resolve_enclave(cwd: Path, explicit_enclave: str = "") -> str:
    if explicit_enclave:
        return explicit_enclave
    home = Path(os.environ.get("HOME", str(Path.home())))
    ws_path = home / ".loopcraft" / "user" / "workspaces.json"
    ws_data = read_json(ws_path, {"workspaces": []})
    cwd_str = str(cwd.resolve())
    best_enc = ""
    best_len = -1
    for ws in ws_data.get("workspaces", []):
        raw_p = ws.get("path", "")
        if not raw_p:
            continue
        expanded = str(home / raw_p[2:]) if raw_p.startswith("~/") else raw_p
        try:
            res_p = str(Path(expanded).resolve())
        except Exception:
            res_p = expanded
        if cwd_str == res_p or cwd_str.startswith(res_p.rstrip(os.sep) + os.sep):
            if len(res_p) > best_len:
                best_len = len(res_p)
                best_enc = ws.get("enclave", "")
    return best_enc or "default"


def link_ticket_proof(cwd: Path, slug: str, ticket_id: str = "", explicit_enclave: str = "") -> dict | None:
    home = Path(os.environ.get("HOME", str(Path.home())))
    enclave = resolve_enclave(cwd, explicit_enclave)
    enc_dir = home / ".loopcraft" / "user" / "enclaves" / enclave
    idx_path = enc_dir / "tickets" / "index.json"
    board_path = enc_dir / "board.json"
    if not idx_path.exists():
        return None

    idx = read_json(idx_path, {"tickets": []})
    tickets = idx.get("tickets", [])
    if not tickets:
        return None

    target = None
    if ticket_id:
        for t in tickets:
            if str(t.get("id", "")).upper() == ticket_id.upper():
                target = t
                break
    else:
        for t in tickets:
            if t.get("stage") == "active":
                target = t
                break
        if not target:
            for t in tickets:
                if t.get("stage") == "ready":
                    target = t
                    break

    if not target:
        return None

    board = read_json(board_path, {"columns": []})
    gate_col = None
    for col in board.get("columns", []):
        if col.get("stage") == "gate":
            gate_col = col
            break
    if not gate_col:
        gate_col = {"id": "in-review", "title": "In Review", "stage": "gate"}

    target["proof_slug"] = slug
    target["column"] = gate_col["id"]
    target["column_title"] = gate_col["title"]
    target["stage"] = gate_col["stage"]
    target["updated_at"] = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")

    write_json(idx_path, idx)
    md_path = enc_dir / "tickets" / f"{target['id']}.md"
    md_path.write_text(render_ticket_markdown(target), encoding="utf-8")
    return {"enclave": enclave, "ticket_id": target["id"], "column": target["column_title"]}


def main() -> None:
    parser = argparse.ArgumentParser(description="Build offline interactive Proof Bundle HTML.")
    parser.add_argument("--slug", required=True)
    parser.add_argument("--ticket", default="", help="Optional ticket ID to bind this proof bundle to")
    parser.add_argument("--enclave", default="", help="Optional enclave name override")
    args = parser.parse_args()

    root = Path.cwd()
    proof_dir = root / ".loop" / "artifacts" / f"proof-{args.slug}"
    proof_dir.mkdir(parents=True, exist_ok=True)

    goal = read_json(root / ".loop" / "goal.json", {})
    verify = read_json(root / ".loop" / "artifacts" / "last_verify.json", {})
    sec = read_json(root / ".loop" / "artifacts" / "security" / "summary.json", {})
    ratchet = read_json(root / ".loop" / "artifacts" / "security" / "ratchet.json", {})
    tasks_data = read_json(root / ".loop" / "tasks.json", {"tasks": []})
    manifest = read_json(proof_dir / "manifest.json", {})
    attempts_path = root / ".loop" / "attempts.log"
    attempts = attempts_path.read_text(encoding="utf-8") if attempts_path.exists() else "No retries or strategy pivots required."
    review_path = root / ".loop" / "artifacts" / "review.md"
    review_md = review_path.read_text(encoding="utf-8") if review_path.exists() else ""

    ticket_rec = find_ticket_record(root, args.ticket, args.enclave)
    req_channels = (ticket_rec or {}).get("proof_channels") or manifest.get("proof_channels") or []
    channel_report = verify_proof_channels(proof_dir, req_channels)
    manifest["proof_channels"] = channel_report["proof_channels"]
    manifest["proof_channels_status"] = channel_report["proof_channels_status"]
    manifest["proof_channels_ok"] = channel_report["proof_channels_ok"]
    manifest["missing_channels"] = channel_report["missing_channels"]
    write_json(proof_dir / "manifest.json", manifest)

    skipped_sec = sec.get("skipped_missing", [])
    sec_ran = sec.get("ran", [])
    sec_status = sec.get("status", "UNKNOWN")
    verify_status = str(verify.get("status", "PENDING"))
    is_clean_pass = verify_status == "PASSED" and not skipped_sec
    status_cls = "pass" if is_clean_pass else ("warn" if verify_status == "PASSED" else "fail")
    badge_text = verify_status + (" · DEGRADED SEC" if skipped_sec else "")

    sec_banner = ""
    if skipped_sec:
        missing_str = ", ".join(html.escape(s) for s in skipped_sec)
        sec_banner = (
            f'<div class="alert warn"><strong>Security Coverage Degraded ({html.escape(sec_status)}):</strong> '
            f'Missing scanners: <code>{missing_str}</code>. Run <code>loopcraft doctor</code> for exact install commands.</div>'
        )

    tasks = tasks_data.get("tasks", [])
    task_passed = sum(1 for t in tasks if t.get("status") == "passed")
    task_rows = "".join(
        f'<tr><td><code>{html.escape(str(t.get("id", "")))}</code></td>'
        f'<td>{html.escape(str(t.get("title", "")))}</td>'
        f'<td><span class="pill {html.escape(str(t.get("status", "pending")))}">{html.escape(str(t.get("status", "pending")))}</span></td>'
        f'<td><code>{html.escape(str(t.get("evidence", "")))}</code></td></tr>'
        for t in tasks
    ) or '<tr><td colspan="4" class="muted">No JSON task ledger entries recorded.</td></tr>'

    pred_rows = "".join(
        f'<tr><td>{html.escape(str(k))}</td><td><code>{html.escape(str(v))}</code></td></tr>'
        for k, v in goal.get("predicates", {}).items()
    ) or '<tr><td colspan="2" class="muted">No explicit predicates recorded.</td></tr>'

    checks_pills = "".join(f'<span class="chip">{html.escape(c)}</span>' for c in verify.get("checks", [])) or '<span class="muted">None recorded</span>'

    images = sorted([p.name for p in proof_dir.glob("*.png")] + [p.name for p in proof_dir.glob("*.jpg")] + [p.name for p in proof_dir.glob("*.webp")])
    img_cards = "".join(
        f'<figure class="shot" onclick="openLightbox(\'{html.escape(img)}\')">'
        f'<img src="{html.escape(img)}" alt="{html.escape(img)}" loading="lazy" />'
        f'<figcaption>{html.escape(img)}</figcaption></figure>'
        for img in images
    ) or '<p class="muted">No Playwright screenshots archived in this bundle.</p>'

    arch_diagrams = sorted(p.name for p in proof_dir.glob("*.html") if p.name != "index.html")
    arch_cards = "".join(
        f'<div class="card"><h3>{html.escape(d)}</h3>'
        f'<p><a class="btn" href="{html.escape(d)}" target="_blank">Open Interactive Diagram</a></p>'
        f'<iframe src="{html.escape(d)}" title="{html.escape(d)}" class="diagram-frame"></iframe></div>'
        for d in arch_diagrams
    ) or '<p class="muted">No Archify / Diagram Design HTML maps attached to this Proof Bundle.</p>'

    complexity = html.escape(str(goal.get("complexity_score", manifest.get("complexity_score", "n/a"))))
    lane = html.escape(str(goal.get("lane", manifest.get("lane", "Standard"))))
    head_sha = html.escape(str(verify.get("head_sha", "n/a"))[:12])
    built_at = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    new_cves = ratchet.get("new_count", 0)
    base_cves = ratchet.get("preexisting_count", 0)

    channels_block = (
        f'<div class="card"><h3>Multi-Modal Proof Channels ({len(channel_report["proof_channels"]) - len(channel_report["missing_channels"])}/{len(channel_report["proof_channels"])} verified)</h3>'
        f'{channel_report["snippets_html"] or "<p class=muted>No channel logs captured yet.</p>"}</div>'
        if channel_report["proof_channels"] else ""
    )
    review_block = (
        f'{channels_block}<div class="card"><h3>Two-Stage Skeptical Review</h3><pre>{html.escape(review_md)}</pre></div>'
        if review_md else channels_block
    )

    page = f"""<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>LoopCraft Proof — {html.escape(args.slug)}</title>
<style>
  :root {{
    --bg: #0b0e14; --surface: #121722; --surface-2: #192030; --border: #263043;
    --text: #e6edf7; --muted: #8b9bb4; --accent: #38bdf8;
    --pass: #10b981; --warn: #f59e0b; --fail: #ef4444;
    --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  }}
  [data-theme="light"] {{
    --bg: #f6f8fb; --surface: #ffffff; --surface-2: #f0f4f8; --border: #d8e0ea;
    --text: #111827; --muted: #5b677a; --accent: #0284c7;
  }}
  * {{ box-sizing: border-box; }}
  body {{ margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Inter", system-ui, sans-serif; background: var(--bg); color: var(--text); line-height: 1.5; }}
  .wrap {{ max-width: 1120px; margin: 0 auto; padding: 2rem 1.25rem 4rem; }}
  header {{ display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 1rem; border-bottom: 1px solid var(--border); padding-bottom: 1.25rem; margin-bottom: 1.5rem; }}
  h1 {{ margin: 0; font-size: 1.55rem; letter-spacing: -0.02em; display: flex; align-items: center; gap: .7rem; flex-wrap: wrap; }}
  .sub {{ color: var(--muted); font-size: .92rem; margin-top: .35rem; }}
  .badge {{ font-size: .75rem; font-weight: 700; letter-spacing: .04em; padding: .28rem .7rem; border-radius: 999px; color: #fff; text-transform: uppercase; }}
  .badge.pass {{ background: var(--pass); }}
  .badge.warn {{ background: var(--warn); color: #111; }}
  .badge.fail {{ background: var(--fail); }}
  .btn {{ background: var(--surface-2); color: var(--text); border: 1px solid var(--border); padding: .45rem .85rem; border-radius: 8px; cursor: pointer; font-size: .85rem; text-decoration: none; display: inline-block; }}
  .btn:hover {{ border-color: var(--accent); }}
  .kpis {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: .85rem; margin-bottom: 1.5rem; }}
  .kpi {{ background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: .95rem 1.05rem; }}
  .kpi .lbl {{ font-size: .75rem; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); }}
  .kpi .val {{ font-size: 1.25rem; font-weight: 700; margin-top: .2rem; font-family: var(--mono); }}
  .alert.warn {{ background: rgba(245, 158, 11, .14); border: 1px solid var(--warn); border-radius: 10px; padding: .85rem 1rem; margin-bottom: 1.25rem; }}
  .tabs {{ display: flex; gap: .5rem; flex-wrap: wrap; border-bottom: 1px solid var(--border); margin-bottom: 1.25rem; padding-bottom: .5rem; }}
  .tab {{ background: transparent; border: 1px solid transparent; color: var(--muted); padding: .45rem .85rem; border-radius: 8px; cursor: pointer; font-weight: 600; font-size: .88rem; }}
  .tab.active {{ background: var(--surface); border-color: var(--border); color: var(--text); }}
  .panel {{ display: none; }}
  .panel.active {{ display: block; }}
  .card {{ background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 1.15rem 1.25rem; margin-bottom: 1rem; }}
  .card h3 {{ margin: 0 0 .75rem; font-size: 1rem; }}
  .chips {{ display: flex; flex-wrap: wrap; gap: .45rem; }}
  .chip {{ font-family: var(--mono); font-size: .78rem; background: var(--surface-2); border: 1px solid var(--border); padding: .22rem .55rem; border-radius: 6px; }}
  table {{ width: 100%; border-collapse: collapse; font-size: .9rem; }}
  th, td {{ border-bottom: 1px solid var(--border); padding: .6rem .55rem; text-align: left; vertical-align: top; }}
  th {{ color: var(--muted); font-size: .78rem; text-transform: uppercase; letter-spacing: .05em; }}
  .pill {{ font-family: var(--mono); font-size: .75rem; padding: .18rem .5rem; border-radius: 999px; background: var(--surface-2); }}
  .pill.passed {{ background: rgba(16,185,129,.2); color: var(--pass); }}
  .pill.failed {{ background: rgba(239,68,68,.2); color: var(--fail); }}
  .grid {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 1rem; }}
  .shot {{ margin: 0; background: var(--surface-2); border: 1px solid var(--border); border-radius: 10px; overflow: hidden; cursor: zoom-in; }}
  .shot img {{ width: 100%; height: auto; display: block; }}
  .shot figcaption {{ padding: .5rem .75rem; font-size: .82rem; font-family: var(--mono); color: var(--muted); }}
  .diagram-frame {{ width: 100%; height: 480px; border: 1px solid var(--border); border-radius: 8px; background: #fff; margin-top: .5rem; }}
  pre {{ background: #070a0f; color: #dbeafe; border: 1px solid var(--border); border-radius: 8px; padding: .95rem; overflow-x: auto; font-size: .82rem; font-family: var(--mono); }}
  .muted {{ color: var(--muted); }}
  code {{ font-family: var(--mono); font-size: .86em; }}
  .lightbox {{ position: fixed; inset: 0; background: rgba(0,0,0,.86); display: none; align-items: center; justify-content: center; padding: 2rem; z-index: 50; }}
  .lightbox.open {{ display: flex; }}
  .lightbox img {{ max-width: 95vw; max-height: 90vh; border-radius: 8px; border: 1px solid var(--border); }}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>LoopCraft Proof: {html.escape(args.slug)} <span class="badge {status_cls}">{html.escape(badge_text)}</span></h1>
      <div class="sub">{html.escape(str(goal.get("summary", "Deterministic Verification & Visual Proof Bundle")))} · Built {built_at}</div>
    </div>
    <button class="btn" onclick="toggleTheme()">Toggle Theme</button>
  </header>

  {sec_banner}

  <section class="kpis">
    <div class="kpi"><div class="lbl">HEAD Commit</div><div class="val">{head_sha}</div></div>
    <div class="kpi"><div class="lbl">Complexity / Lane</div><div class="val">{complexity} · {lane}</div></div>
    <div class="kpi"><div class="lbl">Security Scanners</div><div class="val">{len(sec_ran)} run · {len(skipped_sec)} skip</div></div>
    <div class="kpi"><div class="lbl">SCA Brownfield Diff</div><div class="val">{new_cves} new · {base_cves} base</div></div>
    <div class="kpi"><div class="lbl">Task Ledger</div><div class="val">{task_passed}/{len(tasks)} passed</div></div>
  </section>

  <nav class="tabs">
    <button class="tab active" onclick="showTab('overview', this)">Overview &amp; Gates</button>
    <button class="tab" onclick="showTab('visual', this)">Visual Proof ({len(images)})</button>
    <button class="tab" onclick="showTab('tasks', this)">Task Ledger &amp; Pivots</button>
    <button class="tab" onclick="showTab('arch', this)">Diagrams ({len(arch_diagrams)})</button>
    <button class="tab" onclick="showTab('raw', this)">Manifest &amp; Security JSON</button>
  </nav>

  <section id="tab-overview" class="panel active">
    <div class="card"><h3>Gates Executed</h3><div class="chips">{checks_pills}</div></div>
    <div class="card"><h3>Goal Predicates</h3><table><thead><tr><th>Predicate</th><th>Target</th></tr></thead><tbody>{pred_rows}</tbody></table></div>
    {review_block}
  </section>

  <section id="tab-visual" class="panel">
    <div class="card"><h3>Playwright Visual Proof (Click to Zoom)</h3><div class="grid">{img_cards}</div></div>
  </section>

  <section id="tab-tasks" class="panel">
    <div class="card"><h3>JSON Task Ledger (Append-Only)</h3><table><thead><tr><th>ID</th><th>Task</th><th>Status</th><th>Evidence</th></tr></thead><tbody>{task_rows}</tbody></table></div>
    <div class="card"><h3>Pivot &amp; Retry Log</h3><pre>{html.escape(attempts)}</pre></div>
  </section>

  <section id="tab-arch" class="panel">{arch_cards}</section>

  <section id="tab-raw" class="panel">
    <div class="card"><h3>QA &amp; N+1 Query Manifest</h3><pre>{html.escape(json.dumps(manifest, indent=2))}</pre></div>
    <div class="card"><h3>Brownfield Security Ratchet</h3><pre>{html.escape(json.dumps(ratchet, indent=2))}</pre></div>
  </section>
</div>

<div id="lightbox" class="lightbox" onclick="this.classList.remove('open')"><img id="lb-img" alt="Zoomed screenshot" /></div>
<script>
function showTab(id, btn) {{
  document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  document.getElementById('tab-' + id).classList.add('active');
  btn.classList.add('active');
}}
function toggleTheme() {{
  const cur = document.documentElement.getAttribute('data-theme');
  document.documentElement.setAttribute('data-theme', cur === 'dark' ? 'light' : 'dark');
}}
function openLightbox(src) {{
  document.getElementById('lb-img').src = src;
  document.getElementById('lightbox').classList.add('open');
}}
</script>
</body>
</html>"""

    out = proof_dir / "index.html"
    out.write_text(page, encoding="utf-8")
    print(f"[loopcraft:proof] Generated {out}")

    linked = link_ticket_proof(root, args.slug, ticket_id=args.ticket, explicit_enclave=args.enclave)
    if linked:
        print(f"[loopcraft:proof] Linked {linked['ticket_id']} -> {linked['column']} (enclave: {linked['enclave']})")


if __name__ == "__main__":
    main()
