# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| `6.x` | Yes |
| `< 6.0` | No |

## Reporting a Vulnerability

Please do **not** open a public GitHub issue for security vulnerabilities, prompt-injection bypasses, or guardrail escapes.

Report vulnerabilities privately through GitHub Security Advisories for `muhammadraja/loopcraft-ol`:

- `https://github.com/muhammadraja/loopcraft-ol/security/advisories/new`

Include reproduction steps, affected component (`runtime/guardrail.py`, `runtime/sec_diff.py`, `runtime/server.mjs`, CLI, or skill), and any proof-of-concept details. You can expect an initial response within 72 hours.

## Local-First Security Boundaries

- **Control Plane Binding:** `server.mjs` binds strictly to `127.0.0.1` and never exposes user enclaves to public network interfaces.
- **State Isolation:** User enclaves, personas, tickets, and Brain ADRs are isolated in `~/.loopcraft/user/` so repositories stay clean.
- **Defense-in-Depth Gates:** Local guardrails (`guardrail.py`) and brownfield security ratcheting (`sec_diff.py`, `verify.sh`) run locally using `gitleaks`, `opengrep`, `trivy`, and `osv-scanner` when installed.
