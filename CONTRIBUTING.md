# Contributing to LoopCraft Orchestration Layer (`LoopCraft OL`)

Thank you for contributing to `muhammadraja/loopcraft-ol`!

## Workflow

1. Fork or create a branch from `main` (direct pushes to `main` are blocked by repository rulesets).
2. Keep changes focused and minimal—never commit user state (`~/.loopcraft/user/`), `.env` files, or `.loop/` artifacts.
3. Respect the `<3.1 KB` (`3100`-byte) micro-kernel budget for `skills/loopcraft/SKILL.md` (enforced automatically by `tests/test_agents_spec.py`).
4. Verify locally before opening a Pull Request:
   ```bash
   npm test
   gitleaks detect --source . --redact
   ```
5. Open a Pull Request targeting `main` and ensure CI passes and review threads are resolved.
