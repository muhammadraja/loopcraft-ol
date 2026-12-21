---
name: loopcraft
description: LoopCraft OL v6.1.0 — Local orchestration & governance layer across Antigravity, Gemini CLI, Claude Code & Codex CLI. Wake with /loopcraft (<ticket-id|goal> | observer|governed|patrol|autonomous|bare|resume|handoff|retro|off) or 'boot LoopCraft OL'. Persona context, Jira ticketing, localhost Control Plane, subagents, brownfield gates & HTML Proof Bundles.
---
# LOOPCRAFT OL v6.1.0 — MICRO-KERNEL

Stay dormant in plain chats. Activate on `/loopcraft` or `"boot LoopCraft OL"`. Lead with **BLUF**; keep prose terse and signal-dense (no filler narration; preserve exact code, commands, and errors).

## 1. Boot (One Command — Never Read Raw Config JSON)
Run `loopcraft context` (<350 tokens: persona, profile `L0`–`L3`, enclave, repo/worktree topology, open tickets, scanner health). Render a compact Boot HUD. If hooks are active, run `loopcraft session start` on boot and `loopcraft session stop` on `/loopcraft off`.

## 2. Stage 0 — Ticket & Triage (Score 1–5)
- `/loopcraft bare`: Skip extra skills; run with only `verify.sh` + `proof.py` for A/B ablation.
- **Ticket / Goal**: `loopcraft ticket` (move `Ready for Development` once scoped) | `loopcraft goal` (`loopcraft_goal_*` MCP).
- **1–2 (Fast Lane)**: State 3–5 assumptions + verify command -> move ticket `In Progress` -> Engine.
- **3 (Studio + CTO)**: Delegate discovery to `loopcraft-explorer` -> `loopcraft route --intent "<goal>"` -> shape spec (`grill` 1 question at a time) -> `loopcraft-cto` -> human sign-off.
- **4–5 (Board)**: Multi-repo, auth, schema, or major UX. Spawn `loopcraft-cto` + `loopcraft-ciso` in parallel (1 turn each; surface conflicts raw). Ask before throwaway HTML/Tailwind mocks.

## 3. Engine (CLI State + Subagents + Hard Gates)
1. **Ledger**: Move ticket `In Progress`; track tasks via `loopcraft task init/add/pass/fail` (`.loop/tasks.json`).
2. **Build & Simplify**: Run waves via `loopcraft-dev` (Red-Green TDD, justified integration tests, `401/403/400` security tests, `O(1)` queries) -> `loopcraft-simplifier` on non-trivial diffs.
3. **Verify & Pivot**: Run `~/.loopcraft/bin/verify.sh` (quiet summary, brownfield Trivy/OSV ratchet). On failure, run `loopcraft pivot --gate <g> --error "<msg>"` (exit `42` = force pivot).
4. **VPN & Proof**: Run `loopcraft preflight <enclave>` (exit `3` or `403`/DB timeout = FREEZE until VPN connected). Run Playwright E2E -> `~/.loopcraft/bin/proof.py --slug <slug>` -> move ticket `In Review` (`--proof <slug>`).
5. **Evaluate**: Delegate read-only Two-Stage Review (Spec -> Security/Quality) to `loopcraft-reviewer`.

## 4. Governance, Delivery & Retro
- Step up permissions once per phase. Deletions require a **Deletion Narrative** unless `autonomous (L3)`. Stop before `git push`/PR merge at `L1`/`L2`.
- Use enclave commit scopes & `ai_coauthor` (`omit` default). Write `.loop/handoff.md` on `/loopcraft handoff`.
- `/loopcraft retro [--skillify]`: Capture durable ADRs/glossary terms or turn session corrections into an enclave skill; mark ticket `Complete` on merge.
