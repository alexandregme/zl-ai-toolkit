---
name: setup-permissions
description: Ensures .claude/settings.json allows the commands the zl runner agents need (pnpm test/lint/build/install) plus Read/Edit of the user's global settings.json for the auto-update check, so project-check runs without permission prompts. Idempotent — adds only missing rules.
---

# setup-permissions — Grant runner permissions

Make sure `.claude/settings.json` `permissions.allow` contains the rules the zl agents need, so they run without prompts. **Merge into the existing arrays — never replace them.**

Required allow rules (the same list is `ALLOW` in `scripts/settings/sync.mjs`, which the weekly `zl-ai-toolkit` workflow runs in every app: change both together):
- `Bash(pnpm test:*)`
- `Bash(pnpm lint:*)` — heads up: the standard `lint` script auto-fixes (`eslint . --fix` + `prettier --write`), so pre-allowing this lets a lint run **write to the repo without a prompt**. That silent auto-fix is intended; drop this rule if you want lint edits to prompt.
- `Bash(pnpm build:*)`
- `Bash(pnpm install:*)`
- `Read(~/.claude/settings.json)` — the `project-check` auto-update step reads the user's global settings; without this, reading a file outside the project prompts.
- `Edit(~/.claude/settings.json)` — the same step may add the `autoUpdate` entry.

Steps:
1. Read `.claude/settings.json`. **Note whether it already existed** — if it is missing you will create it (`{ "permissions": { "allow": [] } }`).
2. Add any rule above not already present to `permissions.allow`; keep all existing entries.
3. Report a clear before/after: which rules you **added** and which were **already present**.
4. **First-run reload flag.** End your report with one of:
   - If you **just created** `.claude/settings.json` (it did not exist before): **"⚠️ settings.json was just created — restart Claude Code (quit and reopen) before running the installer/runners, or those subagents won't see the new permissions and will prompt."**
   - If the file already existed and you only appended (or nothing was missing): **"✅ permissions ready — no reload needed."**

Why the flag: the main thread hot-reloads `permissions` live, but a **subagent** dispatched later in the SAME session keeps the permission snapshot from session start — so a newly-**created** settings.json reaches subagents (installer/runners) only after a restart. Appending to a file that already existed at session start is fine without a restart.
