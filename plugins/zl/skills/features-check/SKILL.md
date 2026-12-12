---
name: features-check
description: Use when the user calls the features check on an app — it reads the app's pages from the repo's "page:" labels on GitHub, runs the feature checks (first, HTTP calls only inside feature thunks, features/<feature>/store/<feature>.thunks.ts), opens or updates one GitHub issue per check and file signed with the pages that reach it, and then fixes the issues one by one, each on its own branch from origin/main with its own pull request that closes it. Runs locally, on demand. With dry-run it only prints; with issues-only it stops before the loop.
argument-hint: "[dry-run | issues-only] [check-id] [limit]"
---

# features-check: Check the features, open the issues, fix them one by one

One call does the whole loop, on the user's machine:

1. **Pages** — from the repo's `page: <route>` labels on GitHub, which the `zl-pages` workflow keeps.
2. **Check** — on `origin/main`, the feature checks run as a script (no model: same tree, same issues).
3. **Issues** — one per check and file, the smallest unit a PR can close, signed with the `page:` labels of the pages that reach the file.
4. **Loop** — one issue at a time: a branch from `origin/main`, the fix by `feature-fixer`, lint, test and build, a commit, and a PR with `Closes #n`. Then the next.

Asking for this skill is asking for the issues and the PRs: open them without asking again. Never merge a PR, never push to `main`, never force-push.

| Argument | Effect |
|---|---|
| `dry-run` | steps 1–3 print what would change; no GitHub writes, no loop |
| `issues-only` | steps 1–3 write the issues; no loop |
| a check id (`thunks`) | only that check |
| a number (`3`) | the loop opens at most that many PRs |

## The checks

| id | What it asks | How it finds it |
|---|---|---|
| `thunks` | An HTTP call (`fetch`, `XMLHttpRequest`, `axios`, `ky`…) lives only in the feature's thunks at `features/<feature>/store/<feature>.thunks.ts`, next to its slice; components and hooks only dispatch it. Server code goes in a `server/` folder or `app/api/`. | The rule `zl/no-http-outside-thunks` of the kit's ESLint config (an error; a warning while the issues are open), run through the app's own ESLint |

A new check is one entry in `scripts/features/checks.mjs` and one fix guide in `skills/features-fix/checks/<id>.md`.

**Execution discipline (here and in every agent dispatched below).** One command at a time — no `;`/`&&`/`|` chaining, no `echo`/exit-code tricks — and read each command's own output.

## 0. Before anything

1. Find the scripts with the block of `zl:pages` step 1; it prints `ZL_FEATURES=<folder>`. The guides are at `<ZL_FEATURES>/../../skills/features-fix/checks/<id>.md`. Write both paths in full from here on.
2. Run from the app's folder, which is a git repo with a GitHub remote, and `gh auth status` is logged in.
3. `git status --porcelain` must be empty. If it isn't, **stop and ask**: the loop switches branches, and the user's uncommitted work is theirs to commit or stash. Never stash, commit or discard it yourself.
4. Note the current branch (`git rev-parse --abbrev-ref HEAD`): step 6 goes back to it.
5. `git fetch origin`, then `git switch --detach origin/<default branch>` (the default branch from `gh repo view --json defaultBranchRef`). The check and every fix start from what is merged, not from a feature branch.
6. Dispatch the `installer` agent, so the check and the runners use `origin/main`'s dependencies.

## 1–3. Pages, check, issues

Run `node <ZL_FEATURES>/check.mjs .` first (prints the plan, writes nothing). Read its warnings:

- `MISSING_LABEL` (a page with no label) or `STALE_LABEL` (a label whose page is gone): the issues would be signed wrong. **Stop** and offer `zl:pages`, which creates the missing labels and marks the gone pages `outdated: <route>` (or the user dispatches the app's `zl-pages` workflow themselves; never `gh workflow run`). Then call this skill again.
- `has no zl/no-http-outside-thunks rule`: the app's kit is older than the rule. Stop and suggest `zl:zljs-update`.

With `dry-run`, report the plan and stop (step 6 still goes back to the branch). Otherwise run `node <ZL_FEATURES>/check.mjs . --apply`:

- **Opens** an issue per new check and file: title like `HTTP call outside a thunk: src/core/services/x.ts`, the lines linked in the body, labels `area: features`, `check: <id>` and one `page: <route>` per page that reaches the file. A file no page reaches (server code used only by `app/api/`) carries no page label.
- **Updates** an existing one (new lines, new pages) instead of opening another, through the hidden marker `<!-- zl-check: <id> | <file> -->` in its body, and **reopens** one that came back.
- **Closes** the ones whose finding is gone: HEAD is `origin/main` with a clean tree, so the fix is merged.

A file reaches a page when the page, its layouts, or anything they import (a barrel `index.ts` followed only through the names actually imported, `import type` skipped) imports it.

With `issues-only`, report and stop here.

## 4. The work list

Run `node <ZL_FEATURES>/check.mjs . --json`: every finding group with its `pages` and its open `issue`. Drop the ones that already have an open PR: `gh pr list --state open --search "Closes #<n> in:body" --json number,url` — report them as `PR already open`.

Order: pages by number of issues, most first, ties by route; inside a page, by file; then the issues with no page. An issue shared by several pages is done once, under the first page that has it. Stop at the limit, when one was given.

**The rule back to error.** While an app still has HTTP calls outside thunks, `zl-lint init` (the zl-quality-kit workflow runs it) lowers `zl/no-http-outside-thunks` to a warning in `eslint.config.mjs`, so lint keeps passing while the issues are open. When the `thunks` check finds nothing on `origin/main` and `eslint.config.mjs` still has the line `{ rules: { "zl/no-http-outside-thunks": "warn" } }`, the last item of the list removes it: when only `...zl` is left, the file goes back to the kit's template, `export { default } from "@alexandregme/zl-quality-kit/eslint";`. Branch `chore/features-thunks-error`, then step 5 without the fixer: lint, test and build must be green with the rule as an error; commit `chore(lint): <the thunks rule back to error>` in the language of the app's commits, and a PR that lists the closed `check: thunks` issues. If the check still finds files, the line stays.

Print the plan (page → issues) before the first fix.

## 5. One issue at a time

For each issue, in order — never two at once:

1. **Branch.** `git switch --detach origin/<default>`, then `git switch -c fix/features-<check>-<issue> origin/<default>`. If that branch exists already (a run that stopped), report it and skip the issue: the user decides.
2. **Fix.** Dispatch `feature-fixer` with the app's folder, the check id, the absolute path of its guide, the issue as JSON (file, lines, messages, pages, issue number), the absolute path of `check.mjs`, and the baseline (none: `origin/main` is expected green; a failure that isn't the fix's is reported, not chased).
3. **Confirm.** `node <ZL_FEATURES>/check.mjs . --json --check <id>`: the issue's file must be gone, and no new file may appear (a fix that moved the problem goes back to `feature-fixer` once).
4. **Validate.** `lint-runner` alone, then `test-runner` and `build-runner` in parallel. A failure goes back to `feature-fixer` once with the log, then the three run again.
5. **Ship, only when 3 and 4 are green.**
   - `commit` agent: one Conventional Commit, `refactor(<feature>): <what moved>` — for example `refactor(encerrados): busca os encerrados por um thunk` in the language of the app's code and commits. No co-author or "Generated with" lines.
   - `pr` agent: push the branch and open the PR against the default branch. Title as the commit. Body: what moved and where, the pages it touches, how it was validated (check, lint, test, build), and the line `Closes #<issue>`. No "Generated with" line.
   - Record the PR URL.
6. **When it isn't green**, don't commit and don't open a PR. Report the issue as `open` with the reason and the failing log, then **stop the loop**: the branch keeps the changes for the user to look at, and switching away would carry them along.

## 6. End

1. Go back to the branch from step 0.4 (`git switch <branch>`). If the loop stopped with changes on a fix branch, stay there and say so.
2. Report:
   - the issues: opened, updated, reopened, closed, with numbers;
   - the loop, per page: issue, file, result (`PR #n <url>`, `PR already open`, `open` + why, `skipped`), and the files each PR touched;
   - what's left for the next call.
3. Next step for the user: review and merge the PRs. Each merge closes its issue; the next call of this skill closes what a PR didn't and finds what's new.
