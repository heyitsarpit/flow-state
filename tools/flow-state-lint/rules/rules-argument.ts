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

const isStoryChain = (node: ESTree.Node): boolean => {
  const current = bare(node);

  if (current.type === "MemberExpression") {
    return isStoryChain(current.object);
  }

  if (current.type === "CallExpression") {
    if (
      current.callee.type === "MemberExpression" &&
      current.callee.object.type === "Identifier" &&
      current.callee.object.name === "Story"
    ) {
      return true;
    }

    return isStoryChain(current.callee);
  }

  return false;
};

const isStorySwitchArg = (node: ESTree.Node) => {
  const unwrapped = bare(node);

  if (unwrapped.type !== "ObjectExpression" || unwrapped.properties.length === 0) return false;

  return unwrapped.properties.every(
    (p) =>
      p.type === "Property" &&
      !p.computed &&
      ((p.key.type === "Identifier" && STORY_SWITCH_KEYS.has(p.key.name)) ||
        (p.key.type === "Literal" && STORY_SWITCH_KEYS.has(String(p.key.value)))),
  );
};

export const rulesArgumentRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "The argument passed to `.rules(...)` must be an arrow function or an identifier holding a `rules(D, build)` build, never a conditional or call expression.",
    },
    messages: {
      rulesArg:
        "Pass an arrow function `({ S, E, turn }) => ({ ... })` or an identifier from `rules(D, build)` to `.rules(...)`, never a conditional or helper call.",
    },
    schema: [],
  },
  createOnce(context) {
    const standaloneRulesNames = new Set<string>(["rules"]);

    return {
      before() {
        standaloneRulesNames.clear();
        standaloneRulesNames.add("rules");

        return relativePath(context.filename) !== undefined;
      },
      ImportDeclaration(node: ESTree.ImportDeclaration) {
        for (const spec of node.specifiers) {
          if (spec.type !== "ImportSpecifier") continue;

          const importedName =
            spec.imported.type === "Identifier"
              ? spec.imported.name
              : spec.imported.type === "Literal"
                ? String(spec.imported.value)
                : undefined;

          if (importedName === "rules") standaloneRulesNames.add(spec.local.name);
        }
      },
      CallExpression(node: ESTree.CallExpression) {
        const isMemberRules =
          node.callee.type === "MemberExpression" &&
          !node.callee.computed &&
          propertyName(node.callee) === "rules";
        const isStandaloneRules =
          node.callee.type === "Identifier" &&
          standaloneRulesNames.has(node.callee.name) &&
          node.arguments.length >= 2;

        if (!isMemberRules && !isStandaloneRules) {
          return;
        }

        if (node.callee.type === "MemberExpression" && isStoryChain(node.callee.object)) return;

        const first = node.arguments[0];
        const second = node.arguments[1];

        if (
          isMemberRules &&
          node.arguments.length === 1 &&
          first !== undefined &&
          first.type !== "SpreadElement"
        ) {
          if (isStorySwitchArg(first)) return;

          const arg = bare(first);

          if (arg.type === "ArrowFunctionExpression" || arg.type === "Identifier") return;
        } else if (
          node.arguments.length === 2 &&
          second !== undefined &&
          second.type !== "SpreadElement"
        ) {
          const buildArg = bare(second);

          if (buildArg.type === "ArrowFunctionExpression" || buildArg.type === "Identifier") return;
        }

        context.report({
          node: (node.arguments.length === 2 ? second : first) ?? node,
          messageId: "rulesArg",
        });
      },
    };
  },
});
