// The pages of a Next.js app and the files each one reaches through its
// imports. Used by the zl:pages skill (labels) and by zl:features-check, which
// finds the pages of each finding after the check runs.
//
// CLI: node pages.mjs <app>   prints [{ route, file, router, files: [...] }]
import fs from "node:fs";
import path from "node:path";

const EXT = /\.(tsx|ts|jsx|js|mdx)$/;
const RESOLVE_EXT = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mdx"];
const toPosix = (file) => file.split(path.sep).join("/");

const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "node_modules" ? [] : walk(full);
    }
    return [full];
  });

const firstDir = (root, ...candidates) =>
  candidates
    .map((c) => path.join(root, c))
    .find((c) => fs.existsSync(c) && fs.statSync(c).isDirectory());

const toRoute = (segments) => "/" + segments.join("/");

/**
 * The pages, from the route files. Same rules as the zl-pages workflow's
 * discover.mjs (alexandregme/zl-workflows):
 * App Router (app/ or src/app/): every page.{tsx,ts,jsx,js,mdx}. Route groups
 * "(name)" and parallel slots "@name" don't appear in the URL; private folders
 * "_name" and intercepting routes "(.)name" are not pages of their own.
 * Pages Router (pages/ or src/pages/): every file, minus _app, _document,
 * _error, the api/ folder and test or story files.
 */
export function discoverPages(root) {
  const pages = [];

  const appDir = firstDir(root, "src/app", "app");
  if (appDir) {
    for (const file of walk(appDir)) {
      if (!/^page\.(tsx|ts|jsx|js|mdx)$/.test(path.basename(file))) continue;
      const segments = path
        .relative(appDir, path.dirname(file))
        .split(path.sep)
        .filter(Boolean);
      if (segments.some((s) => s.startsWith("_") || /^\(\.+\)/.test(s)))
        continue;
      const route = toRoute(
        segments.filter((s) => !/^\(.*\)$/.test(s) && !s.startsWith("@")),
      );
      pages.push({
        route,
        file: toPosix(path.relative(root, file)),
        router: "app",
        appDir,
      });
    }
  }

  const pagesDir = firstDir(root, "src/pages", "pages");
  if (pagesDir) {
    for (const file of walk(pagesDir)) {
      const rel = path.relative(pagesDir, file);
      if (!EXT.test(rel) || /\.(test|spec|stories|d)\.[^.]+$/.test(rel))
        continue;
      const segments = rel.replace(EXT, "").split(path.sep);
      if (segments[0] === "api" || /^_(app|document|error)$/.test(segments[0]))
        continue;
      if (segments.at(-1) === "index") segments.pop();
      pages.push({
        route: toRoute(segments),
        file: toPosix(path.relative(root, file)),
        router: "pages",
      });
    }
  }

  // A parallel slot repeats the route of its parent: keep the parent's file.
  const slot = (p) => (p.file.includes("/@") ? 1 : 0);
  const seen = new Set();
  return pages
    .sort(
      (a, b) =>
        a.route.localeCompare(b.route) ||
        slot(a) - slot(b) ||
        a.file.localeCompare(b.file),
    )
    .filter((p) => !seen.has(p.route) && seen.add(p.route));
}

/** tsconfig.json is JSONC: drops comments and trailing commas, keeps strings. */
function parseJsonc(text) {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j;
    } else if (char === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (char === "/" && text[i + 1] === "*") {
      i = text.indexOf("*/", i + 2) + 1;
    } else {
      out += char;
    }
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

/** The `paths` aliases of tsconfig.json (or jsconfig.json), as [prefix, targets]. */
function readAliases(root) {
  const file = ["tsconfig.json", "jsconfig.json"]
    .map((name) => path.join(root, name))
    .find((name) => fs.existsSync(name));
  if (!file) return [];
  const { compilerOptions = {} } = parseJsonc(fs.readFileSync(file, "utf8"));
  const base = path.join(root, compilerOptions.baseUrl || ".");
  return Object.entries(compilerOptions.paths || {}).map(
    ([alias, targets]) => [
      alias.replace(/\*$/, ""),
      targets.map((target) => path.join(base, target.replace(/\*$/, ""))),
    ],
  );
}

function resolveFile(candidate) {
  const tries = [
    candidate,
    ...RESOLVE_EXT.map((ext) => candidate + ext),
    ...RESOLVE_EXT.map((ext) => path.join(candidate, "index" + ext)),
  ];
  return tries.find((file) => fs.existsSync(file) && fs.statSync(file).isFile());
}

/** Resolves an import to a file of the app, or null for a package. */
function resolveImport(from, specifier, aliases) {
  if (specifier.startsWith(".")) {
    return resolveFile(path.resolve(path.dirname(from), specifier));
  }
  for (const [prefix, targets] of aliases) {
    if (!specifier.startsWith(prefix)) continue;
    for (const target of targets) {
      const found = resolveFile(target + specifier.slice(prefix.length));
      if (found) return found;
    }
  }
  return null;
}

/**
 * In the App Router a page renders inside the layout, template, loading,
 * error and not-found files of its folder and of every folder above it.
 */
function wrappers(page, root) {
  if (page.router !== "app") return [];
  const found = [];
  let dir = path.dirname(path.join(root, page.file));
  while (dir.startsWith(page.appDir)) {
    for (const name of [
      "layout",
      "template",
      "loading",
      "error",
      "not-found",
    ]) {
      const file = resolveFile(path.join(dir, name));
      if (file) found.push(file);
    }
    if (dir === page.appDir) break;
    dir = path.dirname(dir);
  }
  return found;
}

const ALL = "*";

// `import a, { b as c, type D } from "x"`, `export { e } from "x"`,
// `export * from "x"`, `import "x"`, `import("x")`, `require("x")`.
const FROM =
  /\b(import|export)\s+(type\s+)?([\w\s{},*$]*?)\s*from\s*["']([^"']+)["']/g;
const BARE = /\bimport\s*["']([^"']+)["']/g;
const DYNAMIC = /\b(?:import|require)\(\s*["']([^"']+)["']\s*\)/g;

const stripComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/** `{ a, b as c, type D }` → [["a", "a"], ["b", "c"]], type-only dropped. */
const specifiers = (braces) =>
  braces
    .replace(/[{}]/g, "")
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part && !part.startsWith("type "))
    .map((part) => {
      const [original, local = original] = part.split(/\s+as\s+/);
      return [original.trim(), local.trim()];
    });

/**
 * The edges of a file: what it imports and re-exports, by name. A type-only
 * statement is skipped: it runs no code. `names` is a Set of the imported
 * names, or ALL. Re-exports also carry `exported`, the names they provide.
 */
function edgesOf(source) {
  const code = stripComments(source);
  const edges = [];
  let rest = code;

  for (const [statement, kind, typeOnly, clause, specifier] of code.matchAll(
    FROM,
  )) {
    rest = rest.replace(statement, "");
    if (typeOnly) continue;
    const braces = clause.match(/{[^}]*}/)?.[0] ?? "";
    const outside = clause.replace(braces, "").replace(/,/g, " ").trim();

    if (kind === "import") {
      const names = new Set(specifiers(braces).map(([original]) => original));
      if (/\*\s+as\s+\w+/.test(outside)) names.add(ALL);
      else if (outside) names.add("default");
      if (names.size) edges.push({ specifier, names });
    } else if (/^\*$/.test(outside)) {
      edges.push({ specifier, star: true });
    } else if (/^\*\s+as\s+(\w+)$/.test(outside)) {
      const [, name] = outside.match(/as\s+(\w+)/);
      edges.push({ specifier, exported: new Map([[name, ALL]]) });
    } else {
      const exported = new Map(
        specifiers(braces).map(([original, local]) => [local, original]),
      );
      if (exported.size) edges.push({ specifier, exported });
    }
  }
  for (const pattern of [BARE, DYNAMIC]) {
    for (const [statement, specifier] of rest.matchAll(pattern)) {
      rest = rest.replace(statement, "");
      edges.push({ specifier, names: new Set([ALL]) });
    }
  }

  const barrel = !rest.replace(/["']use (client|server)["']/g, "").replace(/[\s;]/g, "");
  return { edges, barrel };
}

/**
 * Every file of the app a page reaches through its imports, page included.
 * A barrel (a file of re-exports only, like a feature's index.ts) is followed
 * only through the re-exports that provide the names asked of it, so
 * importing one component from `@/features/x` doesn't reach the whole feature.
 */
export function reachableFiles(root, page, aliases = readAliases(root)) {
  const asked = new Map(); // file → Set of names already followed, or ALL
  const queue = [path.join(root, page.file), ...wrappers(page, root)].map(
    (file) => [file, new Set([ALL])],
  );

  while (queue.length) {
    const [file, names] = queue.pop();
    const before = asked.get(file) ?? new Set();
    if (before.has(ALL)) continue;
    const fresh = names.has(ALL)
      ? new Set([ALL])
      : new Set([...names].filter((name) => !before.has(name)));
    if (!fresh.size) continue;
    asked.set(file, new Set([...before, ...fresh]));
    if (!/\.(tsx?|jsx?|mjs|cjs)$/.test(file)) continue;

    const { edges, barrel } = edgesOf(fs.readFileSync(file, "utf8"));
    const everything = fresh.has(ALL) || !barrel;

    for (const edge of edges) {
      const target = resolveImport(file, edge.specifier, aliases);
      if (!target) continue;
      if (edge.names) {
        // A barrel has no own code: its imports only feed its re-exports.
        if (!barrel) queue.push([target, edge.names]);
      } else if (edge.star) {
        queue.push([target, everything ? new Set([ALL]) : fresh]);
      } else {
        const wanted = new Set(
          [...edge.exported]
            .filter(([exported]) => everything || fresh.has(exported))
            .map(([, original]) => original),
        );
        if (wanted.size) queue.push([target, wanted]);
      }
    }
  }
  return [...asked.keys()]
    .map((file) => toPosix(path.relative(root, file)))
    .sort();
}

/**
 * A page from its route and file, as a "page: <route>" label describes it
 * ("Page /crm, src/app/(abas)/crm/page.tsx"). Null when the file is gone.
 */
export function pageFromFile(root, route, file) {
  if (!fs.existsSync(path.join(root, file))) return null;
  const appDir = ["src/app", "app"]
    .map((dir) => path.join(root, dir))
    .find((dir) => path.join(root, file).startsWith(dir + path.sep));
  return appDir
    ? { route, file, router: "app", appDir }
    : { route, file, router: "pages" };
}

/** Adds to each page the files it reaches. */
export function withFiles(root, pages) {
  const aliases = readAliases(root);
  return pages.map((page) => ({
    route: page.route,
    file: page.file,
    router: page.router,
    files: reachableFiles(root, page, aliases),
  }));
}

/** The pages with the files each one reaches. */
export function pagesWithFiles(root) {
  const aliases = readAliases(root);
  return discoverPages(root).map((page) => ({
    route: page.route,
    file: page.file,
    router: page.router,
    files: reachableFiles(root, page, aliases),
  }));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const root = path.resolve(process.argv[2] || ".");
  console.log(JSON.stringify(pagesWithFiles(root), null, 2));
}
