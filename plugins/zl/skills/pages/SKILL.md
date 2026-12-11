---
name: pages
description: Use when the GitHub labels of an app's pages are missing or stale and the user wants them synced from this machine instead of waiting for the zl-pages workflow — one "page: <route>" per page, one "area: <name>" per area and one "check: <id>" per feature check. zl:features-check reads the pages from these labels and stops when they don't match the app. Writes labels with gh; with the argument dry-run it only prints.
argument-hint: "[dry-run]"
---

# pages: The pages of the app, as GitHub labels

The `zl-pages` workflow keeps these labels every week. `zl:features-check` reads the app's pages from them, signs its issues with them and walks its loop page by page, so it stops when a page has no label or a label points to a page that's gone. This skill is the local way out: the same sync, run here.

It reads the route files (App Router `app/` or `src/app/`, Pages Router `pages/` or `src/pages/`), with the same rules as the `zl-pages` workflow of `alexandregme/zl-workflows`, and syncs the labels of the app's repo:

- creates the missing ones and fixes the color or description of the ones that drifted;
- **pages change**: the label of a page that no longer exists is never deleted. It is renamed to `outdated: <route>`, grey, with "Outdated: page <route> no longer exists (was <file>)" as description. A rename on GitHub reaches every issue that carries the label, so their history stays readable. `zl:features-check` ignores outdated labels, and swaps them for the current pages when it updates an issue;
- a page that comes back (an `outdated: <route>` label and the page in the route files again) gets its `page: <route>` label back, issues included;
- never touches a label it doesn't own (`bug`, `sugestao`…).

Run it from the app's folder. It needs `gh` logged in with write access to the repo's issues.

## 1. Find the scripts

The scripts ship with the plugin. Run this once; it prints the folder (the fallback picks the newest installed copy when `CLAUDE_PLUGIN_ROOT` isn't set):

```bash
unsetopt nomatch 2>/dev/null || true
ZL="${CLAUDE_PLUGIN_ROOT:-}/scripts/features"
if [ ! -f "$ZL/check.mjs" ]; then
  ZL=""
  for p in ~/.claude/plugins/cache/zl-ai-toolkit/zl/*/scripts/features ~/.claude/plugins/marketplaces/zl-ai-toolkit/plugins/zl/scripts/features; do
    [ -f "$p/check.mjs" ] || continue
    if [ -z "$ZL" ] || [ "$p/check.mjs" -nt "$ZL/check.mjs" ]; then ZL="$p"; fi
  done
fi
echo "ZL_FEATURES=$ZL"
```

Shell state doesn't survive between Bash calls: write the printed path in full in the next commands. Empty means the plugin isn't installed; say so and stop.

## 2. Sync

- With the argument `dry-run`: `node <ZL_FEATURES>/labels.mjs .` — prints the plan, writes nothing.
- Otherwise: `node <ZL_FEATURES>/labels.mjs . --apply`. Asking for this skill is asking for the sync.

`STATUS=NO_PAGES` means no route folder was found: stop, the labels stay as they are.

## 3. Report

A short table from the output: pages found, labels restored, created, updated, and marked outdated (`OUTDATED=page: /x → outdated: /x`). Then suggest calling `zl:features-check` again.
