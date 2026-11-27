// Planted violations for no-bare-export, run through oxlint with vite.config.ts options.
// Run: node --experimental-strip-types tools/flow-state-lint/rules/no-bare-export.test.ts
import assert from "node:assert/strict";
import { join } from "node:path";

import { inWorkdir } from "./test-support.ts";

const files: Record<string, { text: ReadonlyArray<string>; fires: ReadonlyArray<number> }> = {
  "fixtures/shop/machines/planted.ts": {
    text: [
      "export const BareBox = machine(Box, ({ S }) => ({ default: S.A }));", // fires
      "export const RuledBox = BareBox.rules(() => ({ invariants: { Ok: () => true } }));",
      "const NamedBare = machine(Box, ({ S }) => ({ default: S.A }));",
      "export { NamedBare };", // fires
      "export const RuledNamed = NamedBare.rules(() => ({ invariants: { Ok: () => true } }));",
      "export const BareTrait = trait({ id: 'T', hostEvents: {}, memory: {} }, () => ({}));", // fires
      "export const RuledTrait = BareTrait.rules(() => ({ invariants: { Ok: () => true } }));",
      "export const BareSub = subroutine({ id: 'S', states: ['A'], default: 'A', hostEvents: {} }, () => ({ states: { A: {} } }));", // fires
      "export const RuledSub = BareSub.rules(() => ({ invariants: { Ok: () => true } }));",
      "const BarePrivate = machine(Box, ({ S }) => ({ default: S.A }));",
      "export const RuledPrivate = BarePrivate.rules(() => ({ invariants: { Ok: () => true } }));",
      "export const DirectRuled = machine(Box, ({ S }) => ({ default: S.A })).rules(() => ({ invariants: { Ok: () => true } }));",
      "export const NoRulesExported = machine(Box, ({ S }) => ({ default: S.A }));",
      "const AliasTarget = machine(Box, ({ S }) => ({ default: S.A }));",
      "const AliasExport = AliasTarget;",
      "export { AliasExport };", // fires
      "export const DirectAliasExport = AliasTarget;", // fires
      "export const RuledAliasTarget = AliasTarget.rules(() => ({ invariants: { Ok: () => true } }));",
      "const UnruledAliasTarget = machine(Box, ({ S }) => ({ default: S.A }));",
      "export const SafeAliasExport = UnruledAliasTarget;",
      "export const storyItem = Story.machine(DirectRuled, { id: 's', runRules: [] });",
      "storyItem.rules({ off: 'all' });",
    ],
    fires: [1, 4, 6, 8, 16, 17],
  },
};

inWorkdir(({ pkg, write, lint, lines }) => {
  const placed = (path: string) => join(pkg, path.replace(/planted/u, "no-bare-export-planted"));

  for (const [path, { text }] of Object.entries(files)) write(placed(path), `${text.join("\n")}\n`);

  const found = lint();

  for (const [path, { fires }] of Object.entries(files)) {
    assert.deepEqual(
      lines(found, placed(path), "no-bare-export"),
      fires,
      `no-bare-export in ${path}`,
    );
  }
});

console.log("flow-state no-bare-export tests passed");
