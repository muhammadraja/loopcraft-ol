---
name: security-appsec
description: Local defensive AppSec discipline — 5-point STRIDE, brownfield Trivy/OSV/Opengrep ratcheting, redacted git-aware Gitleaks, negative authZ/IDOR tests, and skill supply-chain auditing.
---
# Skill: Local Defensive AppSec

1. **5-Point STRIDE**: Verify AuthZ/IDOR, Input Validation/Injection, SSRF, Secret/PII Hygiene, and Abuse/N+1 bounds on any auth, API, upload, webhook, payment, or SQL change.
2. **Brownfield Ratcheting**: Inspect `.loop/artifacts/security/summary.json`. Block on newly introduced findings (`opengrep --baseline-commit`, `sec_diff.py` baseline diff for Trivy/OSV) and never silence `PASSED_DEGRADED` when a scanner is missing.
3. **Negative Security Tests**: Every new/changed protected route needs `401` unauthenticated, `403`/`404` cross-tenant IDOR, and `400` malformed payload assertions.
4. **Supply-Chain Audit**: Run `~/.loopcraft/bin/guardrail.py --audit-skill <SKILL.md>` before activating new third-party skills.
