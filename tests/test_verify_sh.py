import json
import os
import stat
import subprocess
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
VERIFY_SH = ROOT / "runtime" / "verify.sh"


def _write_exe(path: Path, content: str) -> None:
    path.write_text(content, encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)


def _git(cwd: Path, *args: str) -> str:
    res = subprocess.run(
        ["git", *args],
        cwd=cwd,
        check=True,
        capture_output=True,
        text=True,
    )
    return res.stdout.strip()


def _init_repo(tmp: Path) -> Path:
    repo = tmp / "repo"
    repo.mkdir()
    _git(repo, "init", "-b", "main")
    _git(repo, "config", "user.email", "test@loopcraft.local")
    _git(repo, "config", "user.name", "LoopCraft Test")
    # Copy sec_diff.py beside verify.sh so verify.sh picks up our repo-under-test copy,
    # or invoke VERIFY_SH directly (verify.sh locates sec_diff.py via SCRIPT_DIR).
    (repo / "README.md").write_text("init\n", encoding="utf-8")
    _git(repo, "add", "README.md")
    _git(repo, "commit", "-m", "initial on main")
    return repo


def _setup_stub_bin(tmp: Path, args_log: Path) -> Path:
    bin_dir = tmp / "stub-bin"
    bin_dir.mkdir()

    # Stub gitleaks
    _write_exe(
        bin_dir / "gitleaks",
        f"""#!/usr/bin/env python3
import json, sys
open({str(args_log)!r}, "a").write("gitleaks " + " ".join(sys.argv[1:]) + "\\n")
if "--report-path" in sys.argv:
    idx = sys.argv.index("--report-path")
    open(sys.argv[idx + 1], "w").write("[]")
""",
    )

    # Stub opengrep
    _write_exe(
        bin_dir / "opengrep",
        f"""#!/usr/bin/env python3
import json, sys
open({str(args_log)!r}, "a").write("opengrep " + " ".join(sys.argv[1:]) + "\\n")
if "--output" in sys.argv:
    idx = sys.argv.index("--output")
    open(sys.argv[idx + 1], "w").write(json.dumps({{"results": []}}))
""",
    )

    # Stub trivy
    _write_exe(
        bin_dir / "trivy",
        f"""#!/usr/bin/env python3
import json, sys
open({str(args_log)!r}, "a").write("trivy " + " ".join(sys.argv[1:]) + "\\n")
if "--output" in sys.argv:
    idx = sys.argv.index("--output")
    open(sys.argv[idx + 1], "w").write(json.dumps({{"Results": []}}))
""",
    )

    # Stub osv-scanner (advertises --x-exclude in `scan --help`)
    _write_exe(
        bin_dir / "osv-scanner",
        f"""#!/usr/bin/env python3
import json, sys
if "--help" in sys.argv:
    print("  --x-exclude string   exclude directory paths during scanning")
    sys.exit(0)
open({str(args_log)!r}, "a").write("osv-scanner " + " ".join(sys.argv[1:]) + "\\n")
if "--output" in sys.argv:
    idx = sys.argv.index("--output")
    open(sys.argv[idx + 1], "w").write(json.dumps({{"results": []}}))
""",
    )

    return bin_dir


def _run_verify(repo: Path, bin_dir: Path, extra_env: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
    env = os.environ.copy()
    # Keep system tools (python3, git, bash, grep, sed, sort, etc.) available behind stub scanners.
    env["PATH"] = f"{bin_dir}:{env.get('PATH', '')}"
    if extra_env:
        env.update(extra_env)
    return subprocess.run(
        [str(VERIFY_SH)],
        cwd=repo,
        env=env,
        capture_output=True,
        text=True,
    )


class TestVerifySh(unittest.TestCase):
    def test_dynamic_base_ref_selects_nearest_dev_ancestor(self):
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            args_log = tmp / "calls.log"
            bin_dir = _setup_stub_bin(tmp, args_log)
            repo = _init_repo(tmp)
            main_sha = _git(repo, "rev-parse", "HEAD")

            # Advance dev by 2 commits beyond main
            _git(repo, "checkout", "-b", "dev")
            (repo / "dev1.txt").write_text("d1\n", encoding="utf-8")
            _git(repo, "add", "dev1.txt")
            _git(repo, "commit", "-m", "dev commit 1")
            (repo / "dev2.txt").write_text("d2\n", encoding="utf-8")
            _git(repo, "add", "dev2.txt")
            _git(repo, "commit", "-m", "dev commit 2")
            dev_sha = _git(repo, "rev-parse", "HEAD")

            # Branch feature off dev (+1 commit)
            _git(repo, "checkout", "-b", "feat/test")
            (repo / "feat.txt").write_text("f1\n", encoding="utf-8")
            _git(repo, "add", "feat.txt")
            _git(repo, "commit", "-m", "feat commit")

            res = _run_verify(repo, bin_dir)
            self.assertEqual(res.returncode, 0, res.stdout + "\n" + res.stderr)

            calls = args_log.read_text(encoding="utf-8")
            opengrep_lines = [line for line in calls.splitlines() if line.startswith("opengrep ")]
            self.assertEqual(len(opengrep_lines), 1)
            self.assertIn(f"--baseline-commit {dev_sha}", opengrep_lines[0])
            self.assertNotIn(main_sha, opengrep_lines[0])

            # Explicit LOOPCRAFT_BASE_REF=main must override dynamic selection
            args_log.unlink()
            res_override = _run_verify(repo, bin_dir, {"LOOPCRAFT_BASE_REF": "main"})
            self.assertEqual(res_override.returncode, 0, res_override.stdout + "\n" + res_override.stderr)
            override_lines = [line for line in args_log.read_text(encoding="utf-8").splitlines() if line.startswith("opengrep ")]
            self.assertEqual(len(override_lines), 1)
            self.assertIn(f"--baseline-commit {main_sha}", override_lines[0])

    def test_trivy_and_osv_exclude_untracked_env_and_worktrees(self):
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            args_log = tmp / "calls.log"
            bin_dir = _setup_stub_bin(tmp, args_log)
            repo = _init_repo(tmp)
            _git(repo, "checkout", "-b", "feat/scanners")
            (repo / "app.txt").write_text("ok\n", encoding="utf-8")
            _git(repo, "add", "app.txt")
            _git(repo, "commit", "-m", "add app file")

            # Add untracked local .env and .claude/worktrees/.env (must NOT fail git-secret-hygiene)
            (repo / ".env").write_text("STRIPE_KEY=sk_test_dummy\n", encoding="utf-8")
            wt_dir = repo / ".claude" / "worktrees" / "wt1"
            wt_dir.mkdir(parents=True)
            (wt_dir / ".env").write_text("STRIPE_KEY=sk_test_dummy\n", encoding="utf-8")

            res = _run_verify(repo, bin_dir)
            self.assertEqual(res.returncode, 0, res.stdout + "\n" + res.stderr)
            self.assertIn("PASS  git-secret-hygiene", res.stdout)

            calls = args_log.read_text(encoding="utf-8").splitlines()
            trivy_line = next(line for line in calls if line.startswith("trivy "))
            self.assertIn("--skip-dirs .claude/worktrees", trivy_line)
            self.assertIn("--skip-dirs .loop", trivy_line)
            self.assertIn("--skip-files .env", trivy_line)
            self.assertIn("--skip-files **/.env", trivy_line)

            osv_line = next(line for line in calls if line.startswith("osv-scanner "))
            self.assertIn("--x-exclude .claude/worktrees", osv_line)
            self.assertIn("--x-exclude .loop", osv_line)

    def test_tracked_env_fails_git_secret_hygiene(self):
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            args_log = tmp / "calls.log"
            bin_dir = _setup_stub_bin(tmp, args_log)
            repo = _init_repo(tmp)
            (repo / ".env").write_text("SECRET=should_be_caught\n", encoding="utf-8")
            _git(repo, "add", ".env")
            _git(repo, "commit", "-m", "accidentally track .env")

            res = _run_verify(repo, bin_dir)
            self.assertNotEqual(res.returncode, 0)
            self.assertIn("FAIL  git-secret-hygiene", res.stdout)

    def test_osv_scanner_no_package_sources_exit_128_is_non_fatal(self):
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            args_log = tmp / "calls.log"
            bin_dir = _setup_stub_bin(tmp, args_log)
            _write_exe(
                bin_dir / "osv-scanner",
                """#!/usr/bin/env python3
import sys
if "--help" in sys.argv:
    print("  --x-exclude string   exclude directory paths during scanning")
    sys.exit(0)
sys.stderr.write("No package sources found, --help for usage information.\\n")
sys.exit(128)
""",
            )
            repo = _init_repo(tmp)

            res = _run_verify(repo, bin_dir)
            self.assertEqual(res.returncode, 0, res.stdout + "\n" + res.stderr)
            self.assertIn("PASS  osv-scanner-collect (no lockfiles)", res.stdout)


if __name__ == "__main__":
    unittest.main()
