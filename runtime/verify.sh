#!/usr/bin/env bash
set -euo pipefail

# LoopCraft OL v6.1.0 — Quiet Context-Safe Verification + Brownfield OSS Security Gate
ROOT_DIR="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$ROOT_DIR"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STEP_TIMEOUT="${LOOPCRAFT_STEP_TIMEOUT:-180}"
IN_GIT_REPO=0
git rev-parse --is-inside-work-tree >/dev/null 2>&1 && IN_GIT_REPO=1

ARTIFACTS_DIR="$ROOT_DIR/.loop/artifacts"
LOG_DIR="$ARTIFACTS_DIR/logs"
SEC_DIR="$ARTIFACTS_DIR/security"
MASTER_LOG="$ARTIFACTS_DIR/verify.log"
mkdir -p "$LOG_DIR" "$SEC_DIR"
: > "$MASTER_LOG"

if [[ -d "$ROOT_DIR/.git/info" ]]; then
  grep -qxF ".loop/" "$ROOT_DIR/.git/info/exclude" 2>/dev/null || echo ".loop/" >> "$ROOT_DIR/.git/info/exclude"
fi

STAGED_ONLY=0
VERBOSE=0
for arg in "$@"; do
  [[ "$arg" == "--staged" ]] && STAGED_ONLY=1
  [[ "$arg" == "--verbose" ]] && VERBOSE=1
done

BASE_REF="HEAD"
MERGE_BASE="HEAD"
if [[ "$IN_GIT_REPO" -eq 1 ]]; then
  if [[ -n "${LOOPCRAFT_BASE_REF:-}" ]] && git rev-parse --verify --quiet "$LOOPCRAFT_BASE_REF" >/dev/null 2>&1; then
    BASE_REF="$LOOPCRAFT_BASE_REF"
    MERGE_BASE=$(git merge-base "$BASE_REF" HEAD 2>/dev/null || echo "HEAD")
  else
    UPSTREAM_REF=$(git rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>/dev/null || true)
    BEST_REF=""
    BEST_MB=""
    BEST_DIST=""
    for cand in "$UPSTREAM_REF" origin/dev dev origin/develop develop origin/main main origin/master master; do
      [[ -n "$cand" ]] || continue
      git rev-parse --verify --quiet "$cand" >/dev/null 2>&1 || continue
      mb=$(git merge-base "$cand" HEAD 2>/dev/null || true)
      [[ -n "$mb" ]] || continue
      dist=$(git rev-list --count "${mb}..HEAD" 2>/dev/null || echo 0)
      if [[ "$dist" =~ ^[0-9]+$ ]] && [[ "$dist" -gt 0 ]]; then
        if [[ -z "$BEST_DIST" ]] || [[ "$dist" -lt "$BEST_DIST" ]]; then
          BEST_DIST="$dist"
          BEST_REF="$cand"
          BEST_MB="$mb"
        fi
      fi
    done
    if [[ -n "$BEST_REF" ]]; then
      BASE_REF="$BEST_REF"
      MERGE_BASE="$BEST_MB"
    fi
  fi
fi

if [[ "$IN_GIT_REPO" -eq 0 ]]; then
  CHANGED_FILES=""
elif [[ "$STAGED_ONLY" -eq 1 ]]; then
  CHANGED_FILES=$(git diff --cached --name-only --diff-filter=ACM || true)
else
  CHANGED_FILES=$( (git diff --name-only --diff-filter=ACM "$MERGE_BASE" HEAD 2>/dev/null || true; git diff --name-only --diff-filter=ACM 2>/dev/null || true; git ls-files --others --exclude-standard 2>/dev/null || true) | sort -u | sed '/^$/d' )
fi

FAILED=0
CHECKS_RUN=()
FAILED_STEPS=()
SEC_RAN=()
SEC_SKIPPED=()
SUMMARY_LINES=()

run_with_timeout() {
  local secs="$1"; shift
  python3 - "$secs" "$@" <<'PY'
import subprocess, sys
secs = int(sys.argv[1])
cmd = sys.argv[2:]
try:
    res = subprocess.run(cmd, timeout=secs)
    sys.exit(res.returncode)
except subprocess.TimeoutExpired:
    sys.stderr.write(f"[loopcraft:timeout] Command exceeded {secs}s: {' '.join(cmd)}\n")
    sys.exit(124)
PY
}

run_step() {
  local kind="$1"
  local label="$2"
  shift 2
  local safe_name="${label//[^a-zA-Z0-9._-]/_}"
  local step_log="$LOG_DIR/${safe_name}.log"
  local start_s="$SECONDS"

  [[ "$kind" == "sec" ]] && SEC_RAN+=("$label") && CHECKS_RUN+=("sec:$label") || CHECKS_RUN+=("$label")

  set +e
  run_with_timeout "$STEP_TIMEOUT" "$@" > "$step_log" 2>&1
  local rc=$?
  set -e
  local elapsed=$((SECONDS - start_s))

  {
    echo "=== [$kind:$label] exit=$rc (${elapsed}s) ==="
    cat "$step_log"
    echo ""
  } >> "$MASTER_LOG"

  if [[ "$rc" -eq 0 ]]; then
    SUMMARY_LINES+=("  PASS  ${label} (${elapsed}s)")
  else
    FAILED=1
    FAILED_STEPS+=("$label:$step_log")
    SUMMARY_LINES+=("  FAIL  ${label} (exit=${rc}, ${elapsed}s)")
  fi
}

SEC_RAN+=("git-secret-hygiene")
if [[ "$IN_GIT_REPO" -eq 1 ]]; then
  if git ls-files | grep -E '(^|/)\.env($|\.)|\.(pem|key|p12)$' | grep -Ev '(^|/)\.env\.(example|sample|template)$' >/dev/null 2>&1; then
    FAILED=1
    SUMMARY_LINES+=("  FAIL  git-secret-hygiene (sensitive file tracked in git)")
  else
    SUMMARY_LINES+=("  PASS  git-secret-hygiene")
  fi
fi

if command -v gitleaks >/dev/null 2>&1; then
  if [[ "$IN_GIT_REPO" -eq 1 ]]; then
    if [[ "$STAGED_ONLY" -eq 1 ]]; then
      run_step sec "gitleaks-staged" gitleaks git --staged --redact=100 --no-banner --report-format json --report-path "$SEC_DIR/gitleaks-staged.json"
    else
      run_step sec "gitleaks-precommit" gitleaks git --pre-commit --redact=100 --no-banner --report-format json --report-path "$SEC_DIR/gitleaks-precommit.json"
      if [[ "$BASE_REF" != "HEAD" && "$MERGE_BASE" != "HEAD" ]] && git rev-parse --verify --quiet "$MERGE_BASE" >/dev/null 2>&1; then
        if [[ -n "$(git log --oneline "${MERGE_BASE}..HEAD" 2>/dev/null)" ]]; then
          run_step sec "gitleaks-branch" gitleaks git --log-opts="${MERGE_BASE}..HEAD" --redact=100 --no-banner --report-format json --report-path "$SEC_DIR/gitleaks-branch.json"
        fi
      fi
    fi
  else
    run_step sec "gitleaks-dir" gitleaks dir . --redact=100 --no-banner --report-format json --report-path "$SEC_DIR/gitleaks.json"
  fi
else
  SEC_SKIPPED+=("gitleaks")
fi

SAST_BIN=""
command -v opengrep >/dev/null 2>&1 && SAST_BIN="opengrep"
[[ -z "$SAST_BIN" ]] && command -v semgrep >/dev/null 2>&1 && SAST_BIN="semgrep"
if [[ -n "$SAST_BIN" ]]; then
  SAST_CFG="${LOOPCRAFT_SAST_CONFIG:-auto}"
  [[ -f ".semgrep.yml" ]] && SAST_CFG=".semgrep.yml"
  [[ -f ".opengrep.yml" ]] && SAST_CFG=".opengrep.yml"
  if [[ "$IN_GIT_REPO" -eq 1 && "$BASE_REF" != "HEAD" && "$MERGE_BASE" != "HEAD" ]]; then
    run_step sec "$SAST_BIN" "$SAST_BIN" scan --config "$SAST_CFG" --baseline-commit "$MERGE_BASE" --severity ERROR --error --json --output "$SEC_DIR/sast.json"
  else
    run_step sec "$SAST_BIN" "$SAST_BIN" scan --config "$SAST_CFG" --severity ERROR --error --json --output "$SEC_DIR/sast.json"
  fi
else
  SEC_SKIPPED+=("opengrep")
fi

TRIVY_JSON=""
if command -v trivy >/dev/null 2>&1; then
  TRIVY_JSON="$SEC_DIR/trivy-fs.json"
  run_step sec "trivy-fs-collect" trivy fs --scanners vuln,secret,misconfig --severity HIGH,CRITICAL --ignore-unfixed --skip-dirs .claude/worktrees --skip-dirs .loop --skip-files '.env' --skip-files '**/.env' --skip-files '.env.*' --skip-files '**/.env.*' --exit-code 0 --format json --output "$TRIVY_JSON" .
else
  SEC_SKIPPED+=("trivy")
fi

OSV_JSON=""
if command -v osv-scanner >/dev/null 2>&1; then
  OSV_JSON="$SEC_DIR/osv.json"
  SEC_RAN+=("osv-scanner")
  CHECKS_RUN+=("sec:osv-scanner")
  OSV_ARGS=(scan --recursive --format json --output "$OSV_JSON")
  if osv-scanner scan --help 2>&1 | grep -q -- '--x-exclude'; then
    OSV_ARGS+=(--x-exclude .claude/worktrees --x-exclude .loop)
  fi
  set +e
  run_with_timeout "$STEP_TIMEOUT" osv-scanner "${OSV_ARGS[@]}" . > "$LOG_DIR/osv-scanner.log" 2>&1
  OSV_RC=$?
  set -e
  if [[ "$OSV_RC" -eq 0 || "$OSV_RC" -eq 1 ]]; then
    SUMMARY_LINES+=("  PASS  osv-scanner-collect")
  elif [[ "$OSV_RC" -eq 128 ]] && grep -qi "No package sources found" "$LOG_DIR/osv-scanner.log" 2>/dev/null; then
    OSV_JSON=""
    SUMMARY_LINES+=("  PASS  osv-scanner-collect (no lockfiles)")
  else
    FAILED=1
    FAILED_STEPS+=("osv-scanner:$LOG_DIR/osv-scanner.log")
    SUMMARY_LINES+=("  FAIL  osv-scanner (exit=${OSV_RC})")
  fi
else
  SEC_SKIPPED+=("osv-scanner")
fi

if [[ -n "$TRIVY_JSON" || -n "$OSV_JSON" ]] && [[ -f "$SCRIPT_DIR/sec_diff.py" ]]; then
  DIFF_ARGS=(--baseline "$ROOT_DIR/.loop/security-baseline.json" --out "$SEC_DIR/ratchet.json")
  [[ -n "$TRIVY_JSON" ]] && DIFF_ARGS+=(--trivy "$TRIVY_JSON")
  [[ -n "$OSV_JSON" ]] && DIFF_ARGS+=(--osv "$OSV_JSON")
  run_step sec "sca-brownfield-ratchet" python3 "$SCRIPT_DIR/sec_diff.py" "${DIFF_ARGS[@]}"
fi

SEC_STATUS="PASSED"
if [[ "$FAILED" -ne 0 ]]; then
  SEC_STATUS="FAILED"
elif [[ "${#SEC_SKIPPED[@]}" -gt 0 ]]; then
  SEC_STATUS="PASSED_DEGRADED"
fi

SEC_RAN_JSON=$(python3 -c "import json,sys; print(json.dumps(sys.argv[1:]))" "${SEC_RAN[@]+"${SEC_RAN[@]}"}")
SEC_SKIP_JSON=$(python3 -c "import json,sys; print(json.dumps(sys.argv[1:]))" "${SEC_SKIPPED[@]+"${SEC_SKIPPED[@]}"}")

cat > "$SEC_DIR/summary.json" <<EOF
{
  "status": "$SEC_STATUS",
  "ran": $SEC_RAN_JSON,
  "skipped_missing": $SEC_SKIP_JSON,
  "ratchet_report": ".loop/artifacts/security/ratchet.json",
  "install_hint": "Run 'loopcraft doctor' for exact OS/architecture install commands"
}
EOF

if [[ -f "package.json" ]]; then
  PKG_MGR="npm"; [[ -f "pnpm-lock.yaml" ]] && PKG_MGR="pnpm"; [[ -f "yarn.lock" ]] && PKG_MGR="yarn"
  if [[ -f "turbo.json" && "$IN_GIT_REPO" -eq 1 ]] && command -v npx >/dev/null 2>&1; then
    run_step check "turbo-typecheck-lint" npx turbo run typecheck lint --filter="...[$MERGE_BASE]"
    [[ "$STAGED_ONLY" -eq 0 ]] && run_step check "turbo-test" npx turbo run test --filter="...[$MERGE_BASE]"
  else
    has_script() { python3 -c "import json,sys; sys.exit(0 if sys.argv[1] in json.load(open('package.json')).get('scripts',{}) else 1)" "$1" 2>/dev/null; }
    has_script "typecheck" && run_step check "js-typecheck" "$PKG_MGR" run typecheck
    has_script "lint" && run_step check "js-lint" "$PKG_MGR" run lint
    if [[ "$STAGED_ONLY" -eq 0 ]] && has_script "test"; then
      run_step check "js-test" env CI=true "$PKG_MGR" test
    fi
  fi
fi

if [[ -f "pyproject.toml" || -f "requirements.txt" ]]; then
  PY_CHANGED=$(echo "$CHANGED_FILES" | grep -E '\.py$' || true)
  if [[ -n "$PY_CHANGED" ]]; then
    command -v ruff >/dev/null 2>&1 && run_step check "py-ruff" ruff check $PY_CHANGED
    command -v mypy >/dev/null 2>&1 && run_step check "py-mypy" mypy $PY_CHANGED
  fi
  [[ "$STAGED_ONLY" -eq 0 ]] && command -v pytest >/dev/null 2>&1 && run_step check "py-pytest" pytest -q
fi
if [[ -f "go.mod" ]]; then
  run_step check "go-vet" go vet ./...
  [[ "$STAGED_ONLY" -eq 0 ]] && run_step check "go-test" go test -race ./...
fi

if command -v squawk >/dev/null 2>&1; then
  while IFS= read -r sqlf; do [[ -f "$sqlf" ]] && run_step check "sql-squawk:$sqlf" squawk "$sqlf"; done <<< "$(echo "$CHANGED_FILES" | grep -E '\.sql$' || true)"
fi
if command -v oasdiff >/dev/null 2>&1 && [[ "$IN_GIT_REPO" -eq 1 && "$BASE_REF" != "HEAD" ]]; then
  for spec in openapi.yaml openapi.yml openapi.json; do
    [[ -f "$spec" ]] && git cat-file -e "${BASE_REF}:${spec}" 2>/dev/null && run_step check "api-oasdiff" oasdiff breaking "${BASE_REF}:${spec}" "$spec" --fail-on ERR
  done
fi

echo "[loopcraft:verify] Security=${SEC_STATUS} | MissingScanners=${#SEC_SKIPPED[@]} | Log=.loop/artifacts/verify.log"
for line in "${SUMMARY_LINES[@]}"; do
  echo "$line"
done

if [[ "${#SEC_SKIPPED[@]}" -gt 0 ]]; then
  echo "  WARN  Missing OSS scanners: ${SEC_SKIPPED[*]} (run 'loopcraft doctor')"
fi

if [[ "$FAILED" -ne 0 ]]; then
  echo "[loopcraft:verify] FAILED — tailing failing step(s) (max 25 lines each):" >&2
  for entry in "${FAILED_STEPS[@]}"; do
    fname="${entry%%:*}"
    flog="${entry#*:}"
    echo "--- FAIL: $fname ---" >&2
    tail -n 25 "$flog" >&2 || true
  done
  exit 1
fi

HEAD_SHA=$(git rev-parse HEAD 2>/dev/null || echo "unborn")
DIFF_HASH=$( (git status --porcelain 2>/dev/null || true; git diff HEAD 2>/dev/null || true) | python3 -c "import hashlib,sys; print(hashlib.sha256(sys.stdin.buffer.read()).hexdigest())" )
CHECKS_JSON=$(python3 -c "import json,sys; print(json.dumps(sys.argv[1:]))" "${CHECKS_RUN[@]+"${CHECKS_RUN[@]}"}")

cat > "$ARTIFACTS_DIR/last_verify.json" <<EOF
{
  "head_sha": "$HEAD_SHA",
  "diff_sha256": "$DIFF_HASH",
  "security_status": "$SEC_STATUS",
  "checks": $CHECKS_JSON,
  "status": "PASSED"
}
EOF
echo "[loopcraft:verify] PASSED (SHA: ${HEAD_SHA:0:10} | Security: $SEC_STATUS)"
[[ "$VERBOSE" -eq 1 ]] && cat "$MASTER_LOG" || true
