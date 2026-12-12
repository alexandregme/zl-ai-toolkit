---
name: features-fix
description: Use when fixing features issues in the current working tree without branches or PRs — one page, one issue, or all of them — such as moving an HTTP call out of a service, hook or component into a feature thunk. zl:features-check runs the same fixes in its own loop with one branch and PR per issue; use this one when the user wants the changes left in their tree. Dispatches the feature-fixer agent per issue, confirms each fix with the check script, runs lint, test and build after each page; never commits or closes issues.
argument-hint: "[<route> | #<issue> | all]"
---

# features-fix: Fix the features issues, page by page

`zl:features-check` already fixes its issues in a loop, one branch and one PR per issue. This skill is the same fix **in the working tree**: no branch, no commit, no PR — for when the user wants to look at the changes first, or fix a page by hand on the branch they're on.

The unit of work is one finding group of `zl:features-check`: **one check and one file**, which is one issue. The skill walks the pages, and for each page fixes its issues one at a time through the `feature-fixer` agent, which reads the guide of that check. The check script confirms each fix, and the app's own lint, test and build close each page.

Nothing is committed and no issue is closed here: the user reviews the diff and opens the PR, whose `Closes #n` lines (step 6 prints them) close the issues on merge. The next `zl:features-check` closes whatever is left.

**Execution discipline (for every agent dispatched below).** Instruct each one to run one command at a time — no `;`/`&&`/`|` chaining, no `echo`/exit-code tricks — and to read each command's own output.

## 1. Find the scripts and the guides

Run the block of `zl:pages` step 1; it prints `ZL_FEATURES=<folder>`. The guides are at `<ZL_FEATURES>/../../skills/features-fix/checks/<check>.md`. Write both paths in full from here on.

## 2. Baseline

Errors the app already has are not this skill's. Dispatch `lint-runner` alone (`pnpm lint` auto-fixes in place), then `test-runner` and `build-runner` in parallel. Keep their failures as the **baseline**. A script that doesn't exist is skipped and reported as `–`.

## 3. The work list

Run `node <ZL_FEATURES>/check.mjs . --json`. It prints the current findings of the working tree, grouped by check and file, each with `pages` and its open `issue` number (or `null` when `zl:features-check` hasn't opened it yet: fix it anyway and say so).

Pick by the argument:

| Argument | Work |
|---|---|
| `<route>` (`/crm`) | the items whose `pages` include it |
| `#<n>` | the item with that issue |
| none or `all` | every item, page by page |

Order for `all`: pages by number of items, most first, ties by route; then the items with no page (server code). An item shared by several pages is fixed once, under the first page that has it; the next pages list it as done.

Print the plan as a table (page → issues) before the first dispatch.

## 4. One item at a time

For each item, in order, dispatch **`feature-fixer`** (never two at once: items share files) with:

- the app's folder, the check id and the absolute path of its guide;
- the item as JSON (file, lines, messages, pages, issue);
- the absolute path of `check.mjs`, for its own confirmation;
- the baseline failures, so it doesn't chase them.

When it returns, run `node <ZL_FEATURES>/check.mjs . --json --check <id>` yourself. The item is **fixed** only if its file is no longer listed. A file still listed is **open**, with the agent's reason. A finding that appears in a new file is a fix that moved the problem: hand it back to `feature-fixer` once with the new location, then report it open if it stays.

## 5. After each page

Dispatch `lint-runner` alone, then `test-runner` and `build-runner` in parallel. A failure that isn't in the baseline came from this page's fixes: hand the log to `feature-fixer` for one more round, scoped to those errors, then run the three again. What still fails is reported, with the files, and the loop goes on to the next page.

## 5b. The rule back to error

When the `thunks` check lists nothing after the last page and `eslint.config.mjs` has the line `{ rules: { "zl/no-http-outside-thunks": "warn" } }` that `zl-lint init` added, remove it (back to the kit's template, `export { default } from "@alexandregme/zl-quality-kit/eslint";`, when only `...zl` is left) and run lint, test and build again: the rule is an error from now on. If files are still listed, the line stays.

## 6. Report

1. Per page: issue, file, result (`fixed`, `open` + why, `done earlier` for a shared item), and the files the fix touched.
2. Lint, test and build at the end, against the baseline.
3. Whether the thunks rule went back to error.
4. The `Closes #n` lines of the fixed items with an issue, ready for the PR body.
5. Next step: review the diff and open the PR; after the merge, the next `zl:features-check` closes what the PR didn't.
