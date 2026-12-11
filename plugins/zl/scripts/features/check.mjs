// zl:features-check — runs the feature checks, finds the pages of each finding
// and keeps one GitHub issue per check and file: the smallest unit a fix can
// close on its own. A hidden marker in the body ties the issue to its check
// and file, so a second run updates the issue instead of opening another.
//
// The pages come from the repo's "page: <route>" labels, which the zl-pages
// workflow (or the zl:pages skill) keeps; with --local-pages, from the route
// files instead.
//
// Usage: node check.mjs <app> [--check <id>] [--json] [--apply] [--local-pages]
//   --json   prints the findings, grouped, with the open issue of each, for
//            zl:features-fix; writes nothing
//   --apply  writes to GitHub; without it, only prints what would change
//
// An issue whose finding is gone is closed only when HEAD is the remote
// default branch (origin/main, checked out or detached) with a clean tree: on
// a feature branch the fix isn't merged yet, and the pull request's
// "Closes #n" closes it instead.
import { execFileSync } from "node:child_process";
import path from "node:path";

import { CHECKS } from "./checks.mjs";
import {
  CHECK_COLOR,
  AREA_COLOR,
  AREAS,
  OUTDATED_COLOR,
  OUTDATED_PREFIX,
  PAGE_PREFIX,
  api,
  ensureLabels,
  listLabels,
  pageLabel,
  repoOf,
  write,
} from "./github.mjs";
import { discoverPages, pageFromFile, withFiles } from "./pages.mjs";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => {
  const index = args.indexOf(name);
  return index === -1 ? null : args[index + 1];
};

const root = path.resolve(args.find((arg) => !arg.startsWith("--") && arg !== option("--check")) || ".");
const only = option("--check");
const apply = flag("--apply");
const checks = CHECKS.filter((check) => !only || check.id === only);
if (!checks.length) {
  console.log(`STATUS=UNKNOWN_CHECK — checks: ${CHECKS.map((c) => c.id).join(", ")}`);
  process.exit(1);
}

const { repo, defaultBranch } = repoOf(root);
const existing = listLabels(root, repo);

// 1. the pages: from the labels, unless --local-pages.
const warnings = [];
let source;
if (flag("--local-pages")) {
  source = discoverPages(root);
} else {
  source = [];
  for (const label of existing.values()) {
    // Grey = outdated, for a route too long to carry the "outdated: " prefix.
    if (!label.name.startsWith(PAGE_PREFIX) || label.color.toLowerCase() === OUTDATED_COLOR) continue;
    const route = label.name.slice(PAGE_PREFIX.length);
    const file = (label.description || "").match(/^Page .+?, (.+)$/)?.[1];
    const page = file && pageFromFile(root, route, file);
    if (page) source.push(page);
    else warnings.push(`STALE_LABEL=${label.name} — its file ${file || "(not in the description)"} isn't in the app; zl:pages marks it outdated`);
  }
  const labelled = new Set(source.map((page) => page.route));
  for (const page of discoverPages(root)) {
    if (!labelled.has(page.route)) {
      warnings.push(`MISSING_LABEL=page: ${page.route} — ${page.file} has no label, so its issues won't name it; run zl:pages`);
    }
  }
}
const pages = withFiles(root, source);

// 2. the checks, then the pages of each file they flagged.
const items = [];
for (const check of checks) {
  const byFile = new Map();
  for (const finding of await check.run(root)) {
    if (!byFile.has(finding.file)) byFile.set(finding.file, []);
    byFile.get(finding.file).push(finding);
  }
  for (const [file, findings] of [...byFile].sort(([a], [b]) => a.localeCompare(b))) {
    items.push({
      check: check.id,
      file,
      findings: findings.sort((a, b) => a.line - b.line),
      pages: pages.filter((page) => page.files.includes(file)).map((page) => page.route),
    });
  }
}

const AREA = "area: features";
const MARKER = /<!-- zl-check: (\S+) \| (.+?) -->/;
const marker = (check, file) => `<!-- zl-check: ${check} | ${file} -->`;

const issues = api(
  ["-X", "GET", `repos/${repo}/issues`, "-f", `labels=${AREA}`, "-f", "state=all", "--paginate", "--slurp"],
  { cwd: root },
)
  .flat()
  .filter((issue) => !issue.pull_request);
const byKey = new Map();
for (const issue of issues) {
  const match = (issue.body || "").match(MARKER);
  if (match) byKey.set(`${match[1]} | ${match[2]}`, issue);
}

for (const warning of warnings) console.error(warning);

if (flag("--json")) {
  for (const item of items) {
    const issue = byKey.get(`${item.check} | ${item.file}`);
    item.issue = issue && issue.state === "open" ? issue.number : null;
  }
  console.log(JSON.stringify(items, null, 2));
  process.exit(0);
}

const git = (...gitArgs) =>
  execFileSync("git", gitArgs, { cwd: root, encoding: "utf8" }).trim();

const branch = git("rev-parse", "--abbrev-ref", "HEAD");
const clean = git("status", "--porcelain") === "";
const remoteHead = (() => {
  try {
    return git("rev-parse", `origin/${defaultBranch}`);
  } catch {
    return null;
  }
})();
const canClose = clean && git("rev-parse", "HEAD") === remoteHead;

const fileLink = (file, line) =>
  `https://github.com/${repo}/blob/${defaultBranch}/${file.split("/").map(encodeURIComponent).join("/")}${line ? `#L${line}` : ""}`;

function render(item) {
  const check = CHECKS.find((c) => c.id === item.check);
  const pageList = item.pages.length
    ? item.pages.map((route) => `\`${route}\``).join(", ")
    : "none: no page reaches this file (server code, or a file nothing imports)";
  return [
    marker(item.check, item.file),
    `${check.explain}`,
    "",
    `**File:** [\`${item.file}\`](${fileLink(item.file)})`,
    `**Pages:** ${pageList}`,
    `**Rule:** \`${check.rule}\``,
    "",
    "| Line | Finding |",
    "|---|---|",
    ...item.findings.map(
      (f) => `| [${f.line}](${fileLink(item.file, f.line)}) | ${f.message.replace(/\|/g, "\\|")} |`,
    ),
    "",
    "Fix it with `/zl:features-fix`, page by page. `zl:features-check` keeps this issue: it updates it on every run and closes it once the check passes on the default branch.",
  ].join("\n");
}

// 3. the labels the issues carry.
const pageByRoute = new Map(pages.map((page) => [page.route, page]));
const routes = [...new Set(items.flatMap((item) => item.pages))];
const labelResult = ensureLabels(
  root,
  repo,
  [
    { name: AREA, color: AREA_COLOR, description: AREAS.find(([n]) => n === AREA)[1] },
    ...checks.map((c) => ({ name: c.label, color: CHECK_COLOR, description: c.description.slice(0, 100) })),
    ...routes.map((route) => pageLabel(pageByRoute.get(route))),
  ],
  existing,
  !apply,
);

// 4. the issues: open, update, reopen, close.

// An issue's outdated page labels go when it's updated: it names the current pages.
const ownLabel = (name) =>
  name === AREA ||
  name.startsWith("check: ") ||
  name.startsWith(PAGE_PREFIX) ||
  name.startsWith(OUTDATED_PREFIX);
const plan = { open: [], update: [], reopen: [], close: [], wouldClose: [], same: [] };

for (const item of items) {
  const check = CHECKS.find((c) => c.id === item.check);
  const title = check.title(item.file);
  const body = render(item);
  const labels = [AREA, check.label, ...item.pages.map((route) => PAGE_PREFIX + route)].filter(
    (name) => name.length <= 50,
  );
  const issue = byKey.get(`${item.check} | ${item.file}`);

  if (!issue) {
    apply && (item.number = write(root, "POST", `repos/${repo}/issues`, { title, body, labels }).number);
    plan.open.push(item);
    continue;
  }
  item.number = issue.number;
  const have = issue.labels.map((label) => label.name);
  const keep = have.filter((name) => !ownLabel(name));
  const sameLabels =
    [...have].filter(ownLabel).sort().join() === [...labels].sort().join();
  const reopen = issue.state === "closed";
  if (!reopen && issue.title === title && issue.body === body && sameLabels) {
    plan.same.push(item);
    continue;
  }
  if (apply) {
    write(root, "PATCH", `repos/${repo}/issues/${issue.number}`, {
      title,
      body,
      labels: [...keep, ...labels],
      ...(reopen ? { state: "open" } : {}),
    });
    reopen &&
      write(root, "POST", `repos/${repo}/issues/${issue.number}/comments`, {
        body: `\`zl:features-check\` found this again on \`${branch}\`, so it was reopened.`,
      });
  }
  (reopen ? plan.reopen : plan.update).push(item);
}

const found = new Set(items.map((item) => `${item.check} | ${item.file}`));
const ran = new Set(checks.map((check) => check.id));
for (const [key, issue] of byKey) {
  const [check] = key.split(" | ");
  if (issue.state !== "open" || !ran.has(check) || found.has(key)) continue;
  const item = { number: issue.number, key };
  if (!canClose) {
    plan.wouldClose.push(item);
    continue;
  }
  if (apply) {
    const sha = git("rev-parse", "--short", "HEAD");
    write(root, "POST", `repos/${repo}/issues/${issue.number}/comments`, {
      body: `\`zl:features-check\` passes for this file on \`${branch}\` (${sha}).`,
    });
    write(root, "PATCH", `repos/${repo}/issues/${issue.number}`, {
      state: "closed",
      state_reason: "completed",
    });
  }
  plan.close.push(item);
}

// 5. the report.
const describe = (item) =>
  item.file
    ? `${item.number ? `#${item.number} ` : ""}${item.check} ${item.file} — pages: ${item.pages.join(", ") || "none"} — lines: ${item.findings.map((f) => f.line).join(", ")}`
    : `#${item.number} ${item.key}`;

console.log(`REPO=${repo} BRANCH=${branch}${clean ? "" : " (uncommitted changes)"}`);
for (const [action, list] of Object.entries(labelResult)) {
  for (const name of list) console.log(`LABEL_${action.toUpperCase()}=${name}`);
}
const names = { open: "OPEN", update: "UPDATE", reopen: "REOPEN", close: "CLOSE", wouldClose: "WOULD_CLOSE", same: "SAME" };
for (const [action, list] of Object.entries(plan)) {
  for (const item of list) console.log(`${names[action]}=${describe(item)}`);
}
if (plan.wouldClose.length) {
  console.log(
    `NOTE=${plan.wouldClose.length} issue(s) pass on ${branch}, but close only on origin/${defaultBranch} with a clean tree, or through the PR's "Closes #n".`,
  );
}
const counts = Object.entries(plan).map(([action, list]) => `${names[action].toLowerCase()}=${list.length}`).join(", ");
console.log(`ISSUES=${items.length} (${counts})${apply ? "" : " dry run"}`);
