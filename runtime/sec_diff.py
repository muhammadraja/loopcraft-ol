#!/usr/bin/env python3
"""LoopCraft OL v6.0.0 — Deterministic brownfield vulnerability ratcheting for Trivy & OSV-Scanner."""

import argparse
import json
import sys
from pathlib import Path


def extract_trivy_ids(path: Path) -> set[str]:
    if not path.exists():
        return set()
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return set()
    ids: set[str] = set()
    for res in data.get("Results") or []:
        target = res.get("Target", "")
        for v in res.get("Vulnerabilities") or []:
            vid = v.get("VulnerabilityID") or ""
            pkg = v.get("PkgName") or ""
            sev = str(v.get("Severity") or "").upper()
            fixed = v.get("FixedVersion") or ""
            if sev in {"HIGH", "CRITICAL"} and fixed:
                ids.add(f"trivy:vuln:{vid}:{pkg}:{target}")
        for m in res.get("Misconfigurations") or []:
            mid = m.get("ID") or ""
            sev = str(m.get("Severity") or "").upper()
            status = str(m.get("Status") or "").upper()
            if sev in {"HIGH", "CRITICAL"} and status == "FAIL":
                ids.add(f"trivy:misconfig:{mid}:{target}")
        for s in res.get("Secrets") or []:
            rid = s.get("RuleID") or ""
            ids.add(f"trivy:secret:{rid}:{target}:{s.get('StartLine', '')}")
    return ids


def extract_osv_ids(path: Path) -> set[str]:
    if not path.exists():
        return set()
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return set()
    ids: set[str] = set()
    for res in data.get("results") or []:
        src = (res.get("source") or {}).get("path", "")
        for pkg_entry in res.get("packages") or []:
            pkg = (pkg_entry.get("package") or {}).get("name", "")
            for v in pkg_entry.get("vulnerabilities") or []:
                vid = v.get("id") or ""
                if vid:
                    ids.add(f"osv:{vid}:{pkg}:{src}")
    return ids


def main() -> int:
    parser = argparse.ArgumentParser(description="Brownfield baseline diffing for Trivy and OSV-Scanner.")
    parser.add_argument("--trivy", type=Path, default=None)
    parser.add_argument("--osv", type=Path, default=None)
    parser.add_argument("--baseline", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--update-baseline", action="store_true")
    args = parser.parse_args()

    current = set()
    if args.trivy:
        current |= extract_trivy_ids(args.trivy)
    if args.osv:
        current |= extract_osv_ids(args.osv)

    baseline_created = False
    if args.update_baseline or not args.baseline.exists():
        args.baseline.parent.mkdir(parents=True, exist_ok=True)
        baseline_ids = sorted(i for i in current if not i.startswith("trivy:secret:"))
        args.baseline.write_text(json.dumps({"version": "6.0", "findings": baseline_ids}, indent=2) + "\n", encoding="utf-8")
        baseline_created = True
        baseline_set = set(baseline_ids)
    else:
        try:
            baseline_set = set(json.loads(args.baseline.read_text(encoding="utf-8")).get("findings", []))
        except Exception:
            baseline_set = set()

    new_findings = sorted(i for i in current if i.startswith("trivy:secret:") or i not in baseline_set)
    preexisting = sorted(i for i in current if i in baseline_set and not i.startswith("trivy:secret:"))
    resolved = sorted(i for i in baseline_set if i not in current)

    report = {
        "baseline_created": baseline_created,
        "new_count": len(new_findings),
        "preexisting_count": len(preexisting),
        "resolved_count": len(resolved),
        "new_findings": new_findings,
        "preexisting_findings": preexisting[:50],
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")

    if new_findings:
        sys.stderr.write(f"[loopcraft:sec_diff] {len(new_findings)} NEW high/critical finding(s) introduced (pre-existing baselined: {len(preexisting)}):\n")
        for item in new_findings[:15]:
            sys.stderr.write(f"  - {item}\n")
        return 1

    print(f"[loopcraft:sec_diff] 0 new findings (pre-existing baselined: {len(preexisting)}, resolved: {len(resolved)})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
