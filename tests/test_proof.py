import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PROOF = ROOT / "runtime" / "proof.py"


class ProofViewerTests(unittest.TestCase):
    def test_renders_tabs_tasks_archify_and_degraded_warning(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp)
            pdir = p / ".loop" / "artifacts" / "proof-billing"
            sdir = p / ".loop" / "artifacts" / "security"
            pdir.mkdir(parents=True)
            sdir.mkdir(parents=True)

            (p / ".loop" / "goal.json").write_text(json.dumps({"summary": "Billing alerts", "complexity_score": 4, "lane": "Executive Board", "predicates": {"verify_gate_exit": 0}}), encoding="utf-8")
            (p / ".loop" / "tasks.json").write_text(json.dumps({"slug": "billing", "tasks": [{"id": "T1", "title": "API route", "status": "passed", "evidence": "verify.sh ok"}]}), encoding="utf-8")
            (p / ".loop" / "artifacts" / "last_verify.json").write_text(json.dumps({"head_sha": "abcdef123456", "status": "PASSED", "checks": ["js-test"]}), encoding="utf-8")
            (sdir / "summary.json").write_text(json.dumps({"status": "PASSED_DEGRADED", "ran": ["gitleaks"], "skipped_missing": ["trivy"]}), encoding="utf-8")
            (pdir / "system-map.html").write_text("<html><body>map</body></html>", encoding="utf-8")

            r = subprocess.run(["python3", str(PROOF), "--slug", "billing"], cwd=str(p), capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)
            html_out = (pdir / "index.html").read_text(encoding="utf-8")
            self.assertIn("Executive Board", html_out)
            self.assertIn("DEGRADED SEC", html_out)
            self.assertIn("system-map.html", html_out)
            self.assertIn("T1", html_out)

    def test_auto_links_active_ticket_to_in_review(self):
        with tempfile.TemporaryDirectory() as fake_home, tempfile.TemporaryDirectory() as repo:
            repo_p = Path(repo)
            home_p = Path(fake_home)
            enc_dir = home_p / ".loopcraft" / "user" / "enclaves" / "demo"
            tdir = enc_dir / "tickets"
            tdir.mkdir(parents=True)
            (home_p / ".loopcraft" / "user" / "workspaces.json").write_text(json.dumps({
                "workspaces": [{"enclave": "demo", "path": str(repo_p.resolve()), "profile": "governed"}]
            }), encoding="utf-8")
            idx_file = tdir / "index.json"
            idx_file.write_text(json.dumps({
                "version": "6.0",
                "enclave": "demo",
                "tickets": [{
                    "id": "DEM-101",
                    "title": "Billing proof",
                    "column": "in-progress",
                    "column_title": "In Progress",
                    "stage": "active",
                    "proof_slug": ""
                }]
            }), encoding="utf-8")
            pdir = repo_p / ".loop" / "artifacts" / "proof-billing"
            pdir.mkdir(parents=True)
            (repo_p / ".loop" / "goal.json").write_text(json.dumps({"summary": "Billing", "lane": "Quick Flow"}), encoding="utf-8")
            (repo_p / ".loop" / "tasks.json").write_text(json.dumps({"slug": "billing", "tasks": []}), encoding="utf-8")

            env = dict(os.environ, HOME=str(home_p))
            r = subprocess.run(
                ["python3", str(PROOF), "--slug", "billing"],
                cwd=str(repo_p), env=env, capture_output=True, text=True
            )
            self.assertEqual(r.returncode, 0, r.stderr)
            updated = json.loads(idx_file.read_text(encoding="utf-8"))["tickets"][0]
            self.assertEqual(updated["proof_slug"], "billing")
            self.assertEqual(updated["column"], "in-review")
            self.assertEqual(updated["stage"], "gate")


if __name__ == "__main__":
    unittest.main()
