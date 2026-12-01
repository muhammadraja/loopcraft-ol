import json
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SEC_DIFF = ROOT / "runtime" / "sec_diff.py"


class SecDiffTests(unittest.TestCase):
    def test_brownfield_baseline_passes_preexisting_and_blocks_new(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp)
            trivy = p / "trivy.json"
            osv = p / "osv.json"
            baseline = p / "baseline.json"
            out = p / "ratchet.json"

            trivy.write_text(json.dumps({
                "Results": [{
                    "Target": "package-lock.json",
                    "Vulnerabilities": [{
                        "VulnerabilityID": "CVE-2024-0001",
                        "PkgName": "legacy-lib",
                        "Severity": "HIGH",
                        "FixedVersion": "1.2.3"
                    }]
                }]
            }), encoding="utf-8")
            osv.write_text(json.dumps({"results": []}), encoding="utf-8")

            r1 = subprocess.run(["python3", str(SEC_DIFF), "--trivy", str(trivy), "--osv", str(osv), "--baseline", str(baseline), "--out", str(out)], capture_output=True, text=True)
            self.assertEqual(r1.returncode, 0, r1.stderr)
            self.assertEqual(json.loads(out.read_text(encoding="utf-8"))["new_count"], 0)

            trivy.write_text(json.dumps({
                "Results": [{
                    "Target": "package-lock.json",
                    "Vulnerabilities": [
                        {"VulnerabilityID": "CVE-2024-0001", "PkgName": "legacy-lib", "Severity": "HIGH", "FixedVersion": "1.2.3"},
                        {"VulnerabilityID": "CVE-2026-9999", "PkgName": "new-pkg", "Severity": "CRITICAL", "FixedVersion": "2.0.1"}
                    ]
                }]
            }), encoding="utf-8")
            r2 = subprocess.run(["python3", str(SEC_DIFF), "--trivy", str(trivy), "--osv", str(osv), "--baseline", str(baseline), "--out", str(out)], capture_output=True, text=True)
            self.assertEqual(r2.returncode, 1)

    def test_secrets_are_never_baselined(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp)
            trivy = p / "trivy.json"
            trivy.write_text(json.dumps({
                "Results": [{"Target": "app.js", "Secrets": [{"RuleID": "aws-access-key", "StartLine": 4}]}]
            }), encoding="utf-8")
            r = subprocess.run(["python3", str(SEC_DIFF), "--trivy", str(trivy), "--baseline", str(p / "b.json"), "--out", str(p / "o.json")], capture_output=True, text=True)
            self.assertEqual(r.returncode, 1)


if __name__ == "__main__":
    unittest.main()
