// Planted violations for rules-argument, run through oxlint with vite.config.ts options.
// Run: node --experimental-strip-types tools/flow-state-lint/rules/rules-argument.test.ts
import assert from "node:assert/strict";
import { join } from "node:path";

import { inWorkdir } from "./test-support.ts";

const files: Record<string, { text: ReadonlyArray<string>; fires: ReadonlyArray<number> }> = {
  "fixtures/shop/machines/planted.ts": {
    text: [
      "export const CondBox = machine(Box, ({ S }) => ({ default: S.A })).rules(cond ? a : b);", // fires
      "export const CallBox = machine(Box, ({ S }) => ({ default: S.A })).rules(pick());", // fires
      "export const EmptyCall = machine(Box, ({ S }) => ({ default: S.A })).rules();", // fires
      "export const FnExpr = machine(Box, ({ S }) => ({ default: S.A })).rules(function () { return {}; });", // fires
      "export const ArrowBox = machine(Box, ({ S }) => ({ default: S.A })).rules(() => ({ invariants: { Ok: () => true } }));",
      "export const SharedBox = machine(Box, ({ S }) => ({ default: S.A })).rules(shared);",
      "export const CheckedStory = Story.app(setup, { id: 's', fixtures: [], runRules: [] }).rules({ off: 'all' });",
      "export const ExpectedStory = Story.machine(ArrowBox, { id: 'm', runRules: [] }).rules({ expectBroken: [] });",
      "const chained = ExpectedStory.rules({ off: [] });",
      "const sharedRoot = Root.rules(Box, () => ({ invariants: { Ok: () => true } }));",
      "const badRoot = Root.rules(Box, pick());", // fires
      "const sharedDirect = rules(Box, () => ({ invariants: { Ok: () => true } }));",
      "const badDirect = rules(Box, pick());", // fires
    ],
    fires: [1, 2, 3, 4, 11, 13],
  },
};

inWorkdir(({ pkg, write, lint, lines }) => {
  const placed = (path: string) => join(pkg, path.replace(/planted/u, "rules-argument-planted"));

  for (const [path, { text }] of Object.entries(files)) write(placed(path), `${text.join("\n")}\n`);

  const found = lint();

  for (const [path, { fires }] of Object.entries(files)) {
    assert.deepEqual(
      lines(found, placed(path), "rules-argument"),
      fires,
      `rules-argument in ${path}`,
    );
  }
});

console.log("flow-state rules-argument tests passed");
