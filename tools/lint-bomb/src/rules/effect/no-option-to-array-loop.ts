import { defineRule } from "@oxlint/plugins";

import type { ESTree, SourceCode } from "@oxlint/plugins";

import { memberName, unwrapExpression } from "../../shared/effect/effect-call.ts";
import { importedEffectFunctionName } from "../../shared/effect/effect-import.ts";
import { isPathWithin } from "../../shared/module-path.ts";
import { resolveVariable } from "../../shared/scope.ts";

type RuleOptions = [{ exceptPaths?: string[] }];

const optionOwner = new Set(["Option"]);
const toArrayNames = new Set(["toArray"]);

function isOptionToArrayCallee(sourceCode: SourceCode, callee: ESTree.Expression): boolean {
	if (importedEffectFunctionName(sourceCode, callee, optionOwner, toArrayNames) === "toArray") {
		return true;
	}
	const unwrapped = unwrapExpression(callee);
	if (unwrapped.type !== "MemberExpression" || memberName(unwrapped) !== "toArray") return false;
	const object = unwrapExpression(unwrapped.object);
	if (object.type !== "Identifier" || object.name !== "Option") return false;
	const variable = typeof sourceCode.getScope === "function" ? resolveVariable(sourceCode, object) : null;
	return variable === null || variable.defs.length === 0;
}

function isOptionToArrayCall(sourceCode: SourceCode, expression: ESTree.Expression): boolean {
	const unwrapped = unwrapExpression(expression);
	return unwrapped.type === "CallExpression" && isOptionToArrayCallee(sourceCode, unwrapped.callee);
}

/** Disallow iterating over `Option.toArray(...)` with `for...of` or `.forEach(...)`. */
export const noOptionToArrayLoopRule = defineRule({
	meta: {
		type: "suggestion",
		docs: {
			description: "Disallow looping over Option.toArray(...) with for...of or .forEach(...).",
		},
		schema: [
			{
				type: "object",
				properties: { exceptPaths: { type: "array", items: { type: "string", minLength: 1 } } },
				additionalProperties: false,
			},
		],
		messages: {
			optionToArrayLoop:
				"Iterating over `Option.toArray(...)` allocates a 0/1-element array per iteration just to branch on presence. Use `if (Option.isSome(opt))` or `Option.match` instead.",
		},
	},
	createOnce(context) {
		return {
			before() {
				const options = context.options as Partial<RuleOptions> | undefined;
				const except = options?.[0]?.exceptPaths ?? [];
				return !except.some((path) => isPathWithin(context.filename, path, context.cwd));
			},
			ForOfStatement(node: ESTree.ForOfStatement) {
				if (isOptionToArrayCall(context.sourceCode, node.right)) {
					context.report({ node, messageId: "optionToArrayLoop" });
				}
			},
			CallExpression(node: ESTree.CallExpression) {
				const callee = unwrapExpression(node.callee);
				if (
					callee.type === "MemberExpression" &&
					memberName(callee) === "forEach" &&
					isOptionToArrayCall(context.sourceCode, callee.object)
				) {
					context.report({ node, messageId: "optionToArrayLoop" });
				}
			},
		};
	},
});
