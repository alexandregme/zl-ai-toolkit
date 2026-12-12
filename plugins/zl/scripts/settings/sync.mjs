// zl settings sync — writes into an app's .claude/settings.json what the zl
// plugin needs there, so whoever opens the app in Claude Code gets the plugin
// and its agents run without permission prompts:
//
// - the zl-ai-toolkit marketplace, with auto-update on;
// - the zl plugin enabled;
// - the allow rules of the setup-permissions skill.
//
// It only adds and fixes the keys it owns: every other key, marketplace,
// plugin and rule in the file stays as it is. Running it twice changes
// nothing the second time. The zl-ai-toolkit workflow of alexandregme/zl-workflows
// runs it in every app, from the toolkit's main branch, and opens a PR when
// the file changed; the same command works locally.
//
// Usage: node sync.mjs [app] [--check]
//   app      the app's folder, default the current one
//   --check  only says what would change, exits 1 when something would
//
// Last line of output: SETTINGS=<created|updated|ok> followed by what changed.
import fs from "node:fs";
import path from "node:path";

export const MARKETPLACE = "zl-ai-toolkit";
export const MARKETPLACE_ENTRY = {
  source: { source: "github", repo: "alexandregme/zl-ai-toolkit" },
  autoUpdate: true,
};
export const PLUGIN = `zl@${MARKETPLACE}`;

// The same list as the setup-permissions skill: change both together.
export const ALLOW = [
  "Bash(pnpm test:*)",
  "Bash(pnpm lint:*)",
  "Bash(pnpm build:*)",
  "Bash(pnpm install:*)",
  "Read(~/.claude/settings.json)",
  "Edit(~/.claude/settings.json)",
];

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Returns the settings with what the zl plugin needs, and the list of what
 * changed. Never mutates the object it gets.
 */
export function syncSettings(current) {
  const settings = structuredClone(isObject(current) ? current : {});
  const changes = [];

  const marketplaces = isObject(settings.extraKnownMarketplaces)
    ? settings.extraKnownMarketplaces
    : {};
  const entry = isObject(marketplaces[MARKETPLACE])
    ? marketplaces[MARKETPLACE]
    : {};
  const wanted = { ...entry, ...MARKETPLACE_ENTRY };
  if (!sameJson(entry, wanted)) {
    changes.push(`marketplace ${MARKETPLACE}`);
  }
  settings.extraKnownMarketplaces = { ...marketplaces, [MARKETPLACE]: wanted };

  const plugins = isObject(settings.enabledPlugins)
    ? settings.enabledPlugins
    : {};
  if (plugins[PLUGIN] !== true) {
    changes.push(`plugin ${PLUGIN}`);
  }
  settings.enabledPlugins = { ...plugins, [PLUGIN]: true };

  const permissions = isObject(settings.permissions)
    ? settings.permissions
    : {};
  const allow = Array.isArray(permissions.allow) ? permissions.allow : [];
  const missing = ALLOW.filter((rule) => !allow.includes(rule));
  for (const rule of missing) {
    changes.push(`allow ${rule}`);
  }
  settings.permissions = { ...permissions, allow: [...allow, ...missing] };

  return { settings, changes };
}

const isMain =
  process.argv[1] &&
  fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url));

if (isMain) {
  const args = process.argv.slice(2);
  const check = args.includes("--check");
  const root = path.resolve(args.find((arg) => !arg.startsWith("--")) ?? ".");
  const file = path.join(root, ".claude", "settings.json");
  const exists = fs.existsSync(file);

  let current = {};
  if (exists) {
    try {
      current = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (error) {
      console.log(`SETTINGS=invalid ${file} is not valid JSON: ${error.message}`);
      process.exit(2);
    }
  }

  const { settings, changes } = syncSettings(current);
  const status = !exists ? "created" : changes.length ? "updated" : "ok";

  for (const change of changes) {
    console.log(`${check ? "would add" : "add"}  ${change}`);
  }

  if (!check && changes.length) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(settings, null, 2) + "\n");
  }

  console.log(
    `SETTINGS=${status}${changes.length ? ` (${changes.length} change${changes.length > 1 ? "s" : ""})` : ""}`,
  );
  process.exit(check && changes.length ? 1 : 0);
}
