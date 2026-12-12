// The feature checks of zl:features-check. Each check returns findings
// { file, line, message }; the caller groups them by file, finds the pages of
// each file and opens one issue per check and file. A new check is one more
// entry here and one guide in skills/features-fix/checks/<id>.md.
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const toPosix = (file) => file.split(path.sep).join("/");

/** Imports a package the way the app resolves it, from its node_modules. */
async function importFromApp(root, specifier) {
  const require = createRequire(path.join(root, "package.json"));
  return import(pathToFileURL(require.resolve(specifier)).href);
}

/** Runs one rule of the app's ESLint, with an extra config, on the whole app. */
async function eslintRule(root, ruleId, overrideConfig) {
  const { ESLint } = await importFromApp(root, "eslint");
  const eslint = new ESLint({
    cwd: root,
    overrideConfig,
    ruleFilter: ({ ruleId: id }) => id === ruleId,
  });
  const results = await eslint.lintFiles(["."]);
  return results.flatMap((result) =>
    result.messages
      .filter((message) => message.ruleId === ruleId)
      .map((message) => ({
        file: toPosix(path.relative(root, result.filePath)),
        line: message.line,
        message: message.message,
      })),
  );
}

export const CHECKS = [
  {
    id: "thunks",
    label: "check: thunks",
    description:
      "HTTP calls only inside feature thunks: features/<feature>/store/<feature>.thunks.ts",
    rule: "zl/no-http-outside-thunks",
    title: (file) => `HTTP call outside a thunk: ${file}`,
    explain:
      "An HTTP call (`fetch`, `XMLHttpRequest`, `axios`…) lives only in the feature's thunks at `features/<feature>/store/<feature>.thunks.ts`, next to its slice, so components and hooks stay clean and only dispatch it. Server code goes in a `server/` folder or in `app/api/`.",
    async run(root) {
      const rule = "zl/no-http-outside-thunks";
      // Kit 2.7+: the rule is in the app's own config, maybe lowered to a
      // warning while the issues are open; the check reports it either way.
      try {
        return await eslintRule(root, rule, [
          {
            files: ["**/*.{js,jsx,ts,tsx,mjs,cjs}"],
            rules: { [rule]: "error" },
          },
        ]);
      } catch (error) {
        if (!/plugin "zl"/.test(error.message)) throw error;
      }
      // Kits up to 2.6: only the opt-in `eslint/thunks` export has the rule.
      let config;
      try {
        ({ default: config } = await importFromApp(
          root,
          "@alexandregme/zl-quality-kit/eslint/thunks",
        ));
      } catch {
        throw new Error(
          "The app's @alexandregme/zl-quality-kit has no zl/no-http-outside-thunks rule. Update the kit (zl:zljs-update) before this check.",
        );
      }
      return eslintRule(root, rule, config);
    },
  },
];
