import { defineRule } from "@oxlint/plugins";

import { propertyName, relativePath } from "./shared.ts";

import type { ESTree } from "@oxlint/plugins";

const bare = (node: ESTree.Node): ESTree.Node =>
  node.type === "ParenthesizedExpression" ||
  node.type === "TSAsExpression" ||
  node.type === "TSSatisfiesExpression" ||
  node.type === "TSNonNullExpression"
    ? bare(node.expression)
    : node;

const STORY_SWITCH_KEYS = new Set(["expectBroken", "off"]);

const isStorySwitchArg = (node: ESTree.Node | undefined) => {
  if (node === undefined) return false;

  const unwrapped = bare(node);

  if (unwrapped.type !== "ObjectExpression") return false;

  return unwrapped.properties.every(
    (p) =>
      p.type === "Property" &&
      !p.computed &&
      ((p.key.type === "Identifier" && STORY_SWITCH_KEYS.has(p.key.name)) ||
        (p.key.type === "Literal" && STORY_SWITCH_KEYS.has(String(p.key.value)))),
  );
};

const declarationTargets = (decl: ESTree.VariableDeclarator): string | undefined =>
  decl.id.type === "Identifier" ? decl.id.name : undefined;

export const noBareExportRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "A module that calls `X.rules(...)` must not export the bare `X`: chain `.rules(...)` before exporting.",
    },
    messages: {
      bareExport:
        "`{{name}}` is exported bare even though `.rules(...)` is called on it in this module. Export the ruled value instead so no importer can bypass its rules.",
    },
    schema: [],
  },
  createOnce(context) {
    let enabled = false;
    const exportsByName = new Map<string, Array<ESTree.Node>>();
    const ruledNames = new Set<string>();
    const aliases = new Map<string, string>();

    const recordExport = (name: string, node: ESTree.Node) => {
      const existing = exportsByName.get(name);

      if (existing === undefined) exportsByName.set(name, [node]);
      else existing.push(node);
    };

    const resolveAlias = (name: string) => {
      let current = name;
      const seen = new Set<string>();

      while (!seen.has(current)) {
        seen.add(current);
        const next = aliases.get(current);

        if (next === undefined) break;
        current = next;
      }

      return current;
    };

    return {
      before() {
        exportsByName.clear();
        ruledNames.clear();
        aliases.clear();
        enabled = relativePath(context.filename) !== undefined;

        return enabled;
      },
      VariableDeclarator(node: ESTree.VariableDeclarator) {
        if (node.id.type === "Identifier" && node.init !== null) {
          const target = bare(node.init);

          if (target.type === "Identifier") aliases.set(node.id.name, target.name);
        }
      },
      ExportNamedDeclaration(node: ESTree.ExportNamedDeclaration) {
        if (node.declaration?.type === "VariableDeclaration") {
          for (const decl of node.declaration.declarations) {
            const name = declarationTargets(decl);

            if (name !== undefined && decl.id.type === "Identifier") {
              recordExport(name, decl.id);
            }
          }

          return;
        }

        if (node.source === null) {
          for (const spec of node.specifiers) {
            if (spec.local.type === "Identifier") recordExport(spec.local.name, spec);
          }
        }
      },
      ExportDefaultDeclaration(node: ESTree.ExportDefaultDeclaration) {
        const target = bare(node.declaration);

        if (target.type === "Identifier") recordExport(target.name, target);
      },
      CallExpression(node: ESTree.CallExpression) {
        if (
          node.callee.type !== "MemberExpression" ||
          node.callee.computed ||
          propertyName(node.callee) !== "rules"
        ) {
          return;
        }

        if (isStorySwitchArg(node.arguments[0])) return;

        const target = bare(node.callee.object);

        if (target.type === "Identifier") ruledNames.add(target.name);
      },
      "Program:exit"() {
        const canonicalRuled = new Set<string>();

        for (const name of ruledNames) canonicalRuled.add(resolveAlias(name));

        for (const [name, nodes] of exportsByName) {
          if (!canonicalRuled.has(resolveAlias(name))) continue;

          for (const node of nodes) {
            context.report({ node, messageId: "bareExport", data: { name } });
          }
        }
      },
    };
  },
});
