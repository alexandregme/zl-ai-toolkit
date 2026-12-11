// GitHub through the `gh` CLI, for the zl:pages and zl:features-check scripts.
// Locally `gh` uses the user's login; in a workflow, GH_TOKEN.
import { execFileSync } from "node:child_process";

export const PAGE_PREFIX = "page: ";
export const OUTDATED_PREFIX = "outdated: ";
export const OUTDATED_COLOR = "bfbfbf";
export const PAGE_COLOR = "1d76db";
export const AREA_COLOR = "5319e7";
export const CHECK_COLOR = "0e8a16";

/** The areas the pages are validated for. Same list as the zl-pages workflow, plus features. */
export const AREAS = [
  [
    "area: components",
    "The page builds UI that @alexandregme/zljs already has, or composes it against the rules",
  ],
  [
    "area: state-management",
    "State outside the zljs split: Zustand for library state, Redux for business data",
  ],
  [
    "area: nextjs-config",
    "Next.js setup of the app or of the page that can be better",
  ],
  [
    "area: zljs-improvement",
    "Something the page needs that @alexandregme/zljs should offer",
  ],
  [
    "area: features",
    "Code outside the rules of the features folder, found by zl:features-check",
  ],
];

export function gh(args, { cwd, input } = {}) {
  try {
    return execFileSync("gh", args, {
      cwd,
      encoding: "utf8",
      input,
      stdio: ["pipe", "pipe", "pipe"],
    });
  } catch (error) {
    const text = `${error.stdout || ""}${error.stderr || ""}`;
    if (/HTTP 403|Resource not accessible/.test(text)) {
      throw new Error(
        `The GitHub token can't write issues or labels here. Locally, run \`gh auth status\`; in a workflow, give ZL_GH_TOKEN the Issues permission (Read and write).\n${text}`,
      );
    }
    throw new Error(`gh ${args.join(" ")}\n${text}`);
  }
}

export const api = (args, options) =>
  JSON.parse(gh(["api", ...args], options) || "null");

export const write = (cwd, method, endpoint, body) =>
  api(["-X", method, endpoint, "--input", "-"], {
    cwd,
    input: JSON.stringify(body),
  });

/** owner/name and default branch of the app's repo. */
export function repoOf(cwd) {
  if (process.env.GITHUB_REPOSITORY && process.env.GITHUB_DEFAULT_BRANCH) {
    return {
      repo: process.env.GITHUB_REPOSITORY,
      defaultBranch: process.env.GITHUB_DEFAULT_BRANCH,
    };
  }
  const view = JSON.parse(
    gh(["repo", "view", "--json", "nameWithOwner,defaultBranchRef"], { cwd }),
  );
  return {
    repo: view.nameWithOwner,
    defaultBranch: view.defaultBranchRef.name,
  };
}

export const listLabels = (cwd, repo) =>
  new Map(
    api([`repos/${repo}/labels`, "--paginate", "--slurp"], { cwd })
      .flat()
      .map((label) => [label.name, label]),
  );

export const labelEndpoint = (repo, name) =>
  `repos/${repo}/labels/${encodeURIComponent(name)}`;

export const pageLabel = (page) => ({
  name: PAGE_PREFIX + page.route,
  color: PAGE_COLOR,
  description: `Page ${page.route}, ${page.file}`.slice(0, 100),
});

/**
 * Creates the labels that are missing and fixes color and description of the
 * ones that drifted. Returns the names it created and updated. GitHub caps a
 * name at 50 characters and a description at 100: longer names are skipped.
 */
export function ensureLabels(cwd, repo, wanted, existing, dry) {
  const result = { created: [], updated: [], skipped: [] };
  for (const { name, color, description } of wanted) {
    if (name.length > 50) {
      result.skipped.push(name);
      continue;
    }
    const have = existing.get(name);
    if (!have) {
      dry ||
        write(cwd, "POST", `repos/${repo}/labels`, {
          name,
          color,
          description,
        });
      existing.set(name, { name, color, description });
      result.created.push(name);
    } else if (
      have.color.toLowerCase() !== color ||
      (have.description || "") !== description
    ) {
      dry ||
        write(cwd, "PATCH", labelEndpoint(repo, name), {
          new_name: name,
          color,
          description,
        });
      result.updated.push(name);
    }
  }
  return result;
}
