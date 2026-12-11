// zl:pages — syncs the labels of the app's repo: one "page: <route>" per page,
// one "area: <name>" per area and one "check: <id>" per feature check.
// Creates the missing ones and fixes the ones that drifted. Pages change: the
// label of a page that no longer exists is never deleted, it is renamed to
// "outdated: <route>" (grey), so the issues that carry it keep the history; a
// page that comes back gets its "page: <route>" label back. Labels the skill
// doesn't own are never touched.
//
// Usage: node labels.mjs <app> [--apply]   (without --apply, only prints)
import path from "node:path";

import { CHECKS } from "./checks.mjs";
import {
  AREAS,
  AREA_COLOR,
  CHECK_COLOR,
  OUTDATED_COLOR,
  OUTDATED_PREFIX,
  PAGE_PREFIX,
  ensureLabels,
  labelEndpoint,
  write,
  listLabels,
  pageLabel,
  repoOf,
} from "./github.mjs";
import { discoverPages } from "./pages.mjs";

const root = path.resolve(process.argv[2] || ".");
const dry = !process.argv.includes("--apply");

const pages = discoverPages(root);
if (!pages.length) {
  console.log(
    "STATUS=NO_PAGES — no page found in app/, src/app/, pages/ or src/pages/. Labels were left as they are.",
  );
  process.exit(1);
}

const { repo } = repoOf(root);
const existing = listLabels(root, repo);
const wanted = [
  ...AREAS.map(([name, description]) => ({
    name,
    color: AREA_COLOR,
    description,
  })),
  ...CHECKS.map((check) => ({
    name: check.label,
    color: CHECK_COLOR,
    description: check.description.slice(0, 100),
  })),
  ...pages.map(pageLabel),
];
// A page that came back: its outdated label is renamed back, issues included.
const restored = [];
for (const page of pages) {
  const outdated = OUTDATED_PREFIX + page.route;
  const name = PAGE_PREFIX + page.route;
  if (!existing.has(outdated) || existing.has(name)) continue;
  const label = pageLabel(page);
  dry ||
    write(root, "PATCH", labelEndpoint(repo, outdated), {
      new_name: name,
      color: label.color,
      description: label.description,
    });
  existing.delete(outdated);
  existing.set(name, label);
  restored.push(name);
}

const result = {
  restored,
  ...ensureLabels(root, repo, wanted, existing, dry),
  outdated: [],
};

const names = new Set(wanted.map((label) => label.name));
for (const [name, label] of existing) {
  if (!name.startsWith(PAGE_PREFIX) || names.has(name)) continue;
  const route = name.slice(PAGE_PREFIX.length);
  const file = (label.description || "").match(/^Page .+?, (.+)$/)?.[1];
  const description =
    `Outdated: page ${route} no longer exists${file ? ` (was ${file})` : ""}`.slice(0, 100);
  // GitHub caps a name at 50 characters: a route too long for the prefix,
  // or one already outdated before, keeps its name and only turns grey.
  const renamed = OUTDATED_PREFIX + route;
  const newName =
    renamed.length <= 50 && !existing.has(renamed) ? renamed : name;
  if (newName === name && label.color.toLowerCase() === OUTDATED_COLOR) continue;
  dry ||
    write(root, "PATCH", labelEndpoint(repo, name), {
      new_name: newName,
      color: OUTDATED_COLOR,
      description,
    });
  result.outdated.push(`${name} → ${newName}`);
}

console.log(`REPO=${repo}`);
for (const page of pages) console.log(`PAGE=${page.route} (${page.file})`);
for (const [action, list] of Object.entries(result)) {
  for (const name of list) console.log(`${action.toUpperCase()}=${name}`);
}
const counts = Object.entries(result)
  .map(([action, list]) => `${action}=${list.length}`)
  .join(", ");
console.log(`LABELS=${names.size} (${counts})${dry ? " dry run" : ""}`);
