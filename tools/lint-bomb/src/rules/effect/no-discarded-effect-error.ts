import { defineRule } from "@oxlint/plugins";

import type { ESTree, SourceCode } from "@oxlint/plugins";

import { memberName, unwrapExpression } from "../../shared/effect/effect-call.ts";
import { importedEffectFunctionName } from "../../shared/effect/effect-import.ts";
import { isPathWithin } from "../../shared/module-path.ts";
import { resolveVariable } from "../../shared/scope.ts";

type RuleOptions = [{ exceptPaths?: string[] }];
type ArgumentNode = ESTree.Expression | ESTree.SpreadElement | undefined;
type FunctionLiteral = ESTree.ArrowFunctionExpression | ESTree.Function;

const effectOwner = new Set(["Effect"]);
const singleHandlerMethods = new Set([
	"mapError",
	"catch",
	"catchAll",
	"catchCause",
	"orElseSucceed",
]);
const trackedMethods = new Set([
	...singleHandlerMethods,
	"try",
	"tryPromise",
]);

function resolveEffectMethod(sourceCode: SourceCode, callee: ESTree.Expression): string | null {
	const imported = importedEffectFunctionName(sourceCode, callee, effectOwner, trackedMethods);
	if (imported !== null) return imported;
	const unwrapped = unwrapExpression(callee);
	if (unwrapped.type !== "MemberExpression") return null;
	const name = memberName(unwrapped);
	if (name === null || !trackedMethods.has(name)) return null;
	const object = unwrapExpression(unwrapped.object);
	if (object.type !== "Identifier" || object.name !== "Effect") return null;
	const variable = typeof sourceCode.getScope === "function" ? resolveVariable(sourceCode, object) : null;
	return variable === null || variable.defs.length === 0 ? name : null;
}

function asFunctionLiteral(node: ArgumentNode): FunctionLiteral | null {
	if (node === undefined || node.type === "SpreadElement") return null;
	const unwrapped = unwrapExpression(node);
	return unwrapped.type === "ArrowFunctionExpression" || unwrapped.type === "FunctionExpression"
		? unwrapped
		: null;
}

function catchPropertyHandler(argument: ArgumentNode): ArgumentNode {
	if (argument === undefined || argument.type === "SpreadElement") return undefined;
	const unwrapped = unwrapExpression(argument);
	if (unwrapped.type !== "ObjectExpression") return undefined;
	for (const property of unwrapped.properties) {
		if (property.type !== "Property") continue;
		const keyName = !property.computed && property.key.type === "Identifier"
			? property.key.name
			: property.key.type === "Literal" && typeof property.key.value === "string"
				? property.key.value
				: null;
		if (keyName === "catch") return property.value;
	}
	return undefined;
}

function errorHandlerArguments(method: string, args: ESTree.CallExpression["arguments"]): ArgumentNode[] {
	if (singleHandlerMethods.has(method)) {
		if (args.length === 1) return [args[0]];
		if (args.length >= 2) return [args[1]];
		return [];
	}
	if (method === "try" || method === "tryPromise") {
		const handler = catchPropertyHandler(args[0]);
		return handler === undefined ? [] : [handler];
	}
	return [];
}

/** Require Effect error handlers to accept the upstream error/cause instead of silently discarding it. */
export const noDiscardedEffectErrorRule = defineRule({
	meta: {
		type: "problem",
		docs: {
			description: "Disallow 0-argument callbacks in Effect error handling operators.",
		},
		schema: [
			{
				type: "object",
				properties: { exceptPaths: { type: "array", items: { type: "string", minLength: 1 } } },
				additionalProperties: false,
			},
		],
		messages: {
			discardedError:
				"Error handler takes 0 parameters and silently discards the upstream error/cause. Accept the parameter (for example, `(error) => ...` or `(cause) => ...`) and inspect, preserve, or wrap it instead of dropping failure context.",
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
				const method = resolveEffectMethod(context.sourceCode, node.callee);
				if (method === null) return;
				for (const argument of errorHandlerArguments(method, node.arguments)) {
					const handler = asFunctionLiteral(argument);
					if (handler !== null && handler.params.length === 0) {
						context.report({ node: handler, messageId: "discardedError" });
					}
				}
			},
		};
	},
});
