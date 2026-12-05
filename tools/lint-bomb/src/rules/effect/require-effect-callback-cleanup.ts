import { defineRule } from "@oxlint/plugins";

import type { ESTree, SourceCode } from "@oxlint/plugins";

import { memberName, unwrapExpression } from "../../shared/effect/effect-call.ts";
import { importedEffectFunctionName } from "../../shared/effect/effect-import.ts";
import { isPathWithin } from "../../shared/module-path.ts";
import { resolveVariable } from "../../shared/scope.ts";

type RuleOptions = [{ exceptPaths?: string[] }];

const effectOwner = new Set(["Effect"]);
const callbackNames = new Set(["callback"]);

function isEffectCallbackCall(sourceCode: SourceCode, callee: ESTree.Expression): boolean {
	if (importedEffectFunctionName(sourceCode, callee, effectOwner, callbackNames) === "callback") {
		return true;
	}
	const unwrapped = unwrapExpression(callee);
	if (unwrapped.type !== "MemberExpression" || memberName(unwrapped) !== "callback") return false;
	const object = unwrapExpression(unwrapped.object);
	if (object.type !== "Identifier" || object.name !== "Effect") return false;
	const variable = typeof sourceCode.getScope === "function" ? resolveVariable(sourceCode, object) : null;
	return variable === null || variable.defs.length === 0;
}

function isVoidOrUndefined(expression: ESTree.Expression): boolean {
	const unwrapped = unwrapExpression(expression);
	if (unwrapped.type === "Identifier" && unwrapped.name === "undefined") return true;
	return unwrapped.type === "UnaryExpression" && unwrapped.operator === "void";
}

function isDirectResumeCall(
	fn: ESTree.ArrowFunctionExpression | ESTree.Function,
	expression: ESTree.Expression,
): boolean {
	const firstParam = fn.params[0];
	if (firstParam?.type !== "Identifier") return false;
	const unwrapped = unwrapExpression(expression);
	if (unwrapped.type !== "CallExpression") return false;
	const callee = unwrapExpression(unwrapped.callee);
	return callee.type === "Identifier" && callee.name === firstParam.name;
}

function hasCleanupReturnStatement(statement: ESTree.Statement): boolean {
	switch (statement.type) {
		case "ReturnStatement":
			return statement.argument !== null && !isVoidOrUndefined(statement.argument);
		case "BlockStatement":
			return statement.body.some(hasCleanupReturnStatement);
		case "IfStatement":
			return (
				hasCleanupReturnStatement(statement.consequent) ||
				(statement.alternate !== null && hasCleanupReturnStatement(statement.alternate))
			);
		case "SwitchStatement":
			return statement.cases.some((switchCase) =>
				switchCase.consequent.some(hasCleanupReturnStatement),
			);
		case "TryStatement":
			return (
				hasCleanupReturnStatement(statement.block) ||
				(statement.handler !== null && hasCleanupReturnStatement(statement.handler.body)) ||
				(statement.finalizer !== null && hasCleanupReturnStatement(statement.finalizer))
			);
		case "ForStatement":
		case "ForInStatement":
		case "ForOfStatement":
		case "WhileStatement":
		case "DoWhileStatement":
		case "LabeledStatement":
		case "WithStatement":
			return hasCleanupReturnStatement(statement.body);
		default:
			return false;
	}
}

function hasCleanupReturn(fn: ESTree.ArrowFunctionExpression | ESTree.Function): boolean {
	if (fn.body === null) return true;
	if (fn.body.type === "BlockStatement") {
		return hasCleanupReturnStatement(fn.body);
	}
	return !isVoidOrUndefined(fn.body) && !isDirectResumeCall(fn, fn.body);
}

/** Require Effect.callback registrations to return an Effect cleanup so fiber interruption releases resources. */
export const requireEffectCallbackCleanupRule = defineRule({
	meta: {
		type: "problem",
		docs: {
			description: "Require Effect.callback callbacks to return a cleanup Effect.",
		},
		schema: [
			{
				type: "object",
				properties: { exceptPaths: { type: "array", items: { type: "string", minLength: 1 } } },
				additionalProperties: false,
			},
		],
		messages: {
			missingCleanup:
				"Effect.callback callback must return a cleanup Effect (for example, `return Effect.sync(() => ...)` or `return Effect.void`) so fiber interruption releases listeners, timers, or handles.",
		},
	},
	createOnce(context) {
		return {
			before() {
				const options = context.options as Partial<RuleOptions> | undefined;
				const except = options?.[0]?.exceptPaths ?? [];
				return !except.some((path) => isPathWithin(context.filename, path, context.cwd));
			},
			CallExpression(node: ESTree.CallExpression) {
				if (!isEffectCallbackCall(context.sourceCode, node.callee)) return;
				const firstArgument = node.arguments[0];
				if (firstArgument === undefined || firstArgument.type === "SpreadElement") return;
				const callback = unwrapExpression(firstArgument);
				if (callback.type !== "ArrowFunctionExpression" && callback.type !== "FunctionExpression") return;
				if (!hasCleanupReturn(callback)) {
					context.report({ node: callback, messageId: "missingCleanup" });
				}
			},
		};
	},
});
