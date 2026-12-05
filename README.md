<div align="center">
  <img src="./docs/media/mascot.svg" alt="LoopCraft Mascot" width="52" height="52" />
  <img src="./docs/media/logo-wordmark.svg" alt="LoopCraft Orchestration Layer" width="320" />
  <p><strong>Local-First Orchestration &amp; Governance Layer for AI Coding Workflows.</strong></p>
  <p>
    Zero runtime dependencies · <code>&lt;3.1 KB</code> micro-kernel · Delegated local CLI auth (<code>0</code> stored keys) · Persona-driven 6-screen installer · Jira-familiar Kanban Control Plane (<code>127.0.0.1:4318</code>) · Cross-harness Session CV handoff · Zero-dep stdio MCP server · <code>4/4</code> local OSS security scanners · Offline HTML Proof Bundles
  </p>
  <p>
    <a href="#quick-start">Quick Start</a> ·
    <a href="#why-loopcraft-ol">Why LoopCraft OL</a> ·
    <a href="#6-screen-installer">6-Screen Installer</a> ·
    <a href="#ticket-to-proof-pipeline">Ticket-to-Proof Pipeline</a> ·
    <a href="#architecture">Architecture</a> ·
    <a href="#cli-reference">CLI Reference</a> ·
    <a href="./docs/ROADMAP.md">Roadmap</a>
  </p>
</div>

---

<div align="center">
  <img src="./docs/media/loopcraft-ol-v6-launch-demo.gif" alt="LoopCraft Orchestration Layer v6.0.0 Animated Demo" width="100%" />
  <p><em>6-Screen Setup Installer, Selective Skill Matrix, Liquid Glass Kanban Control Plane, and End-to-End Orchestration Architecture. (<a href="./docs/media/loopcraft-ol-v6-launch-demo.mp4">Watch / Download MP4 Demo</a> · <a href="./docs/media/loopcraft-launch-animation.html">Interactive 60fps Motion Stage</a>)</em></p>
</div>

---

## Quick Start

Launch the interactive 6-screen setup installer with zero global dependencies:

```bash
npx github:muhammadraja/loopcraft-ol
```

Or clone locally:

```bash
git clone https://github.com/muhammadraja/loopcraft-ol.git
cd loopcraft-ol
npm start
```

> **What happens on first run:** **LoopCraft Orchestration Layer** (**LoopCraft OL**) checks `~/.loopcraft/.installed.json`. On a fresh machine, it automatically opens the **6-Screen Setup Installer** at `http://127.0.0.1:4318/?mode=installer` (or runs the identical wizard in your terminal over SSH / `--cli`). Once installed, running `loopcraft` or `npx github:muhammadraja/loopcraft-ol` boots straight into your Kanban Control Plane (`127.0.0.1:4318`).

---

## Why LoopCraft OL?

Most AI coding setups either trap you inside a single vendor's desktop app or bury your context window under 20+ conflicting plugins before you write a single line of code. **LoopCraft Orchestration Layer** gives you one lightweight, vendor-neutral governance layer starting safely at `L1` (`governed`).

| Capability | Prompt-Only Frameworks (`Superpowers`, `GSD`) | Vendor Desktop Apps (`Claude Code`, `Codex`, `Cursor`) | **LoopCraft OL (`v6.1.0`)** |
| :--- | :--- | :--- | :--- |
| **Turn-0 Context Footprint** | 15k–45k tokens of overlapping rules &amp; agents | Single-vendor session state | **`<3.1 KB` micro-kernel** + `<350`-token `loopcraft context` + `omitClaudeMd` subagents |
| **Multi-Harness Orchestration** | Manual markdown copy-paste | Locked to one model family | **Compiles 6 native subagents** across Claude Code, Antigravity, Gemini CLI &amp; Codex CLI |
| **Visual Control Plane &amp; Tickets** | CLI / repo `.planning/` text files | Single-repo worktree panes | **Jira-familiar + customizable Liquid Glass Kanban** (`127.0.0.1:4318`) with live SSE sync |
| **Enterprise &amp; Brownfield Safety** | Generic TDD / review prompts | Basic git diff view | **Brownfield `4/4` OSS security ratcheting**, localhost token auth + CSRF/path guards, `ai_coauthor: omit` |
| **Reviewer Deliverable** | Raw multi-file git diff | Inline diff viewer | **Auto-linked offline HTML Proof Bundle** (Playwright screenshots, diagrams, task ledger, security diff) |
| **Repo Hygiene** | Commits framework folders into repo | App-managed state | **Zero files committed to work repos** — all user state isolated in `~/.loopcraft/user/` |

---

## Visual Overview &amp; Infographic

<div align="center">
  <img src="./docs/media/loopcraft-ol-infographic.png" alt="LoopCraft Orchestration Layer v6.0.0 Architecture & Feature Infographic" width="880" />
</div>

---

## 6-Screen Installer

First-time setup runs in a distraction-free Liquid Glass installer wizard (no empty sidebar clutter), then transitions seamlessly into the main Control Plane:

1. **Environment &amp; Security Probe:** Audits Node.js, Python 3, Git, installed AI harnesses (`Claude Code`, `Antigravity`, `Gemini CLI`, `Codex CLI`), `4/4` local OSS security scanners (`gitleaks`, `opengrep`, `trivy`, `osv-scanner`), and token tools (`RTK`, `Graphify`).
2. **Workspace &amp; Stack Detection:** Discovers single-repo and multi-repo workspaces (filtering out linked git worktrees) and scans stack signals (`Django`, `Postgres`, `React`, `Node`, `Go`, `Multi-Repo`).
3. **Persona &amp; Role Studio:** Saves multi-role profiles (`Full-Stack Developer`, `Backend / Platform`, `Frontend / Design`, `Tech Lead / Staff Architect`, `Founder / Product Builder`) in `~/.loopcraft/user/persona.json` with `Day-Job` (`ai_coauthor: omit`) vs. `Solo` defaults.
4. **Governance Posture (`L0`–`L3`):** Defaults safely to **`L1: Steward (Governed)`**—requiring human plan sign-off, Deletion Narratives, and stopping before `git push` or PR merge—with optional commit scopes and corporate VPN health URLs.
5. **Selective Skill Matrix:** Locks the core kernel, defensive AppSec, `/grill`, and `/wildcard` ON; pre-checks role and stack-detected skills; and runs static prompt-injection audits (`guardrail.py --audit-skill`) on every installed skill.
6. **Live SSE Compilation:** Streams real-time installation progress, compiles all 6 specialist subagents across all 4 runtimes, and launches the Kanban Control Plane.

<div align="center">
  <img src="./docs/screenshots/installer-screen-1-dark.png" alt="Installer Screen 1 — Environment & Security Probe" width="49%" />
  <img src="./docs/screenshots/installer-screen-5-skills.png" alt="Installer Screen 5 — Selective Skill Matrix" width="49%" />
</div>

---

## Ticket-to-Proof Pipeline (Dark, Light &amp; System Themes)

The Control Plane (`http://127.0.0.1:4318`) ships Jira's 5 familiar stages out of the box—**`Backlog` → `Ready for Development` → `In Progress` → `In Review` → `Complete`**—plus custom columns mapped to LoopCraft's 5 lifecycle hooks:

* **Real-Time SSE Sync (`GET /api/events`):** Moving tickets, binding git worktrees, or generating proofs from the CLI updates open browser boards live without reloading.
* **Automatic Ticket ↔ Proof Linking:** Running `proof.py --slug <slug>` automatically attaches `proof_slug` to your active `In Progress` ticket and transitions it to `In Review` for skeptical two-stage review (`loopcraft-reviewer`).
* **Automated Enclave Brain Distillation (`loopcraft brain distill`):** Moving a ticket to `Complete` (or running `/loopcraft retro`) extracts resolved pivot errors and `[BLOCKING]` review lessons into `~/.loopcraft/user/enclaves/<name>/decisions.md`.

<div align="center">
  <img src="./docs/screenshots/control-plane-dark.png" alt="LoopCraft OL Control Plane — Dark Mode" width="49%" />
  <img src="./docs/screenshots/control-plane-light.png" alt="LoopCraft OL Control Plane — Light Mode" width="49%" />
</div>

---

## Architecture

<div align="center">
  <img src="./docs/media/loopcraft-v6-lifecycle-diagram.png" alt="LoopCraft Orchestration Layer v6.0.0 End-to-End Lifecycle Diagram" width="100%" />
</div>

---

## CLI Reference

| Command | Purpose |
| :--- | :--- |
| `npx github:muhammadraja/loopcraft-ol` | Smart entry: launches 6-screen installer if uninitialized, or opens Control Plane UI |
| `loopcraft init [--cli] [--yes] [--upgrade]` | Interactive onboarding, non-interactive setup, or non-destructive runtime upgrade |
| `loopcraft ui` / `loopcraft board` | Launch the Liquid Glass Local Control Plane at `http://127.0.0.1:4318` |
| `loopcraft ticket <create\|list\|move\|edit>` | Manage local or shadow work tickets from the terminal (synced live via SSE) |
| `loopcraft worktree <ticket-id>` | Create an isolated git worktree, copy `.env.example`, and move ticket `In Progress` |
| `loopcraft context [--json]` | Emit `<350`-token boot brief (persona, governance, topology, open tickets, scanner health) |
| `loopcraft agents build` | Compile 6 specialists (`explorer`, `cto`, `ciso`, `dev`, `simplifier`, `reviewer`) across 4 runtimes |
| `loopcraft brain distill` | Extract resolved pivot failures and review lessons into enclave `decisions.md` |
| `loopcraft handoff <create\|show\|resume>` | Generate, view, or delegate a secret-scrubbed Session CV handoff packet across harnesses |
| `loopcraft mcp [config]` | Start zero-dependency stdio MCP server (`loopcraft mcp`) or print zero-secret client snippets |
| `loopcraft hud` | Single-line terminal status bar compatible with Claude Code `statusLine` |
| `loopcraft update [--check]` | Self-updater supporting both `npm` installs and clean `git-clone` forks |
| `loopcraft doctor` | Audit runtimes, delegated CLI paths/versions, `4/4` OSS scanners, token tools, and wiring |
| `loopcraft uninstall [--purge]` | Cleanly remove runtime shims &amp; hooks (preserves `~/.loopcraft/user/` unless `--purge`) |

* **Local Security &amp; Agent Hygiene:** The `127.0.0.1:4318` Control Plane enforces per-session `X-LoopCraft-Token` auth, strict loopback `Host`/`Origin`/`Sec-Fetch-Site` CSRF defense, canonical/symlink containment on `/proof/*` and enclave routes, and compiles Gemini CLI subagents cleanly into `~/.gemini/config/agents/`.

---

## Roadmap

LoopCraft OL follows a **Thin Brain + Real-World Dogfooding First** strategy—keeping orchestration, memory, and verification lightweight while delegating execution loops to native harnesses (`Antigravity`, `Claude Code`, `Gemini CLI`, `Codex CLI`). See [`docs/ROADMAP.md`](./docs/ROADMAP.md) for the 3-stage operating model and milestones (`v6.1.0` → `v6.3.0`).

---

## License

MIT © [muhammadraja](https://github.com/muhammadraja) — *Developed with ♥ by muhammadraja*
