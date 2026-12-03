# LoopCraft OL — Thin Brain & Dogfooding-First Roadmap

**Strategy:** Keep LoopCraft Orchestration Layer (**LoopCraft OL**) as a lightweight, harness-agnostic orchestration, memory, and verification brain. Heavy execution loops stay delegated to the user's active CLI or IDE harness (**Antigravity**, **Claude Code**, **Gemini CLI**, **Codex CLI**) rather than reinventing a bloated agent runtime. Every hardening step is driven by real-world dogfooding across active repositories.

---

## Thin Brain Operating Model

Every non-trivial unit of work flows through three disciplined stages:

1. **Stage 1 — CTO Vetting & Concise Proposal Gate:**
   - Classify intent first; inspect existing codebase, schemas, and docs before proposing changes.
   - Surface ambiguities, architectural trade-offs, security exposure, and UI/UX edge states concisely (no fluff).
   - Wait for explicit human approval before making structural or breaking changes.
2. **Stage 2 — Harness-Native Iterative Execution Loop:**
   - Once vetted, execute inside the user's active CLI/IDE harness with TDD/BDD, DRY modularity, and lint discipline until objective exit criteria pass.
   - Preserve context discipline using compact `loopcraft context` briefs and isolated git worktrees.
3. **Stage 3 — Objective Proof, QA & Release Gate:**
   - Enforce local E2E QA (`npm run test:e2e`), deterministic security checks (`gitleaks`, `opengrep`, `trivy`, `osv-scanner`), offline HTML Proof Bundles, `decisions.md` lesson distillation, and clean PR workflows.

---

## Phased Milestones

### `v6.1.0` — Current Release (Visual Control Plane & E2E Verified Foundation)
- **Frosted Folder-Tab Monolith UI:** Unified dual-polarity frosted glass Control Plane (`Overview`, `Board`, `Brain`, `Studio`) and 6-Screen Onboarding Installer with 3-icon `Dark · Light · System` theme switcher.
- **Mission Control Overview:** Smart Intake natural-language routing (`POST /api/intake`), AI Fleet Velocity & Spend chart, Delivery Pipeline + clickable cross-harness filter tiles, live Session CV feed (`Promote to Ticket`), Momentum Check nudges, and Adaptive Governance slot (`Active Gate` ↔ `Suggested Next Action`).
- **Role Architecture & AI Role Builder:** Built-in `CEO / Executive Operator` role alongside natural-language role synthesis (`POST /api/roles/generate`).
- **Automated Verification:** Full 5-journey Playwright headless browser E2E suite (`npm run test:e2e`) running against isolated temporary `HOME` sandboxes.
- **Local Control Plane Security &amp; Hygiene:** Per-session `X-LoopCraft-Token` auth, loopback `Host`/`Origin`/`Sec-Fetch-Site` CSRF rejection, canonical/symlink traversal containment on `/proof/*` and enclaves (`tests/security.test.mjs`), and `~/.gemini/config/agents` target alignment.

### `v6.2.0` — Post-Dogfooding Brain Hardening
- **Lightweight Intent & Risk Router:** Fast classification and governance-profile matching from plain-English requests and touched-file risk before execution begins.
- **Native `ralph`-Style Iterative Completion Protocol:** Thin skill-level iterative loop inside `skills/loopcraft/SKILL.md` leveraging host harnesses directly until test, security, and proof gates pass.
- **Passive Directory-Wide Session Sensing:** Low-overhead cross-workspace file/git/CLI session sensing to catch untracked work without manual telemetry calls.
- **Dogfooding Calibration:** Prioritized fixes and ergonomics directly from daily production usage.

### `v6.3.0` — Release & Portfolio Readiness
- **Automated Post-Build QA & DevOps Readiness Checklist:** Repeatable release gate checks covering E2E, dependency advisories, secrets, and upgrade safety.
- **Ship-Readiness Exit Criteria for Stalled Projects:** Actionable close-out vs. ship checklists for dormant enclave repositories surfaced in Momentum Check.
- **Cross-Enclave `CEO` Portfolio Telemetry:** Unified spend, RTK token savings, open gates, and release cadence rolled up across multiple enclaves.
