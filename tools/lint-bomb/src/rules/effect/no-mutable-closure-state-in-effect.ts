import { defineRule } from "@oxlint/plugins";

import type { ESTree, SourceCode, Variable } from "@oxlint/plugins";

import { memberName, unwrapExpression } from "../../shared/effect/effect-call.ts";
import { importedEffectFunctionName } from "../../shared/effect/effect-import.ts";
import { isPathWithin } from "../../shared/module-path.ts";
import { resolveVariable } from "../../shared/scope.ts";

type RuleOptions = [{ exceptPaths?: string[] }];
type FunctionNode = ESTree.Function | ESTree.ArrowFunctionExpression;

const effectOwner = new Set(["Effect"]);
const layerOwner = new Set(["Layer"]);
const trackedEffectMethods = new Set(["gen", "sync", "suspend", "map", "flatMap"]);
const callbackMethod = new Set(["callback"]);
const layerEffectMethod = new Set(["effect"]);

function isFunctionNode(node: ESTree.Node): node is FunctionNode {
	return (
		node.type === "FunctionDeclaration" ||
		node.type === "FunctionExpression" ||
		node.type === "ArrowFunctionExpression"
	);
}

function isTransparentWrapper(node: ESTree.Node): boolean {
	return (
		node.type === "ParenthesizedExpression" ||
		node.type === "TSAsExpression" ||
		node.type === "TSSatisfiesExpression" ||
		node.type === "TSTypeAssertion" ||
		node.type === "TSNonNullExpression" ||
		node.type === "TSInstantiationExpression"
	);
}

function functionCallArgument(
	node: FunctionNode,
): { readonly call: ESTree.CallExpression; readonly index: number } | null {
	let current: ESTree.Node = node;
	while (current.parent !== null && isTransparentWrapper(current.parent)) {
		current = current.parent;
	}
	const parent = current.parent;
	if (parent?.type !== "CallExpression") return null;
	const index = parent.arguments.findIndex(
		(argument) => argument.type !== "SpreadElement" && unwrapExpression(argument) === node,
	);
	return index === -1 ? null : { call: parent, index };
}

function resolveEffectMember(
	sourceCode: SourceCode,
	callee: ESTree.Expression,
	owners: ReadonlySet<string>,
	names: ReadonlySet<string>,
): string | null {
	const imported = importedEffectFunctionName(sourceCode, callee, owners, names);
	if (imported !== null) return imported;
	const unwrapped = unwrapExpression(callee);
	if (unwrapped.type !== "MemberExpression") return null;
	const name = memberName(unwrapped);
	if (name === null || !names.has(name)) return null;
	const object = unwrapExpression(unwrapped.object);
	if (object.type !== "Identifier" || !owners.has(object.name)) return null;
	const variable = typeof sourceCode.getScope === "function" ? resolveVariable(sourceCode, object) : null;
	return variable === null || variable.defs.length === 0 ? name : null;
}

function isEffectCallbackRegistration(sourceCode: SourceCode, fn: FunctionNode): boolean {
	const argument = functionCallArgument(fn);
	if (argument === null) return false;
	return (
		argument.index === 0 &&
		resolveEffectMember(sourceCode, argument.call.callee, effectOwner, callbackMethod) === "callback"
	);
}

function isTrackedEffectCallback(sourceCode: SourceCode, fn: FunctionNode): boolean {
	const argument = functionCallArgument(fn);
	if (argument === null) return false;
	const { call, index } = argument;
	const method = resolveEffectMember(sourceCode, call.callee, effectOwner, trackedEffectMethods);
	if (method === null) return false;
	if (method === "sync" || method === "suspend") return index === 0;
	if (method === "map" || method === "flatMap") {
		return call.arguments.length === 1 ? index === 0 : index === 1;
	}
	if (method === "gen") {
		if (call.arguments.length <= 1) return index === 0;
		const first = call.arguments[0];
		if (first !== undefined && first.type !== "SpreadElement" && !isFunctionNode(unwrapExpression(first))) {
			return index === 1;
		}
		return index === 0;
	}
	return false;
}

function isWithinRange(inner: ESTree.Node, outer: ESTree.Node): boolean {
	return inner.start >= outer.start && inner.end <= outer.end;
}

function isLayerEffectBodyCall(
	sourceCode: SourceCode,
	call: ESTree.CallExpression,
	mutationNode: ESTree.Node,
): boolean {
	if (resolveEffectMember(sourceCode, call.callee, layerOwner, layerEffectMethod) === "effect") {
		const effectArgument = call.arguments[1];
		return (
			effectArgument !== undefined &&
			effectArgument.type !== "SpreadElement" &&
			isWithinRange(mutationNode, effectArgument)
		);
	}
	const unwrappedCallee = unwrapExpression(call.callee);
	if (
		unwrappedCallee.type === "CallExpression" &&
		resolveEffectMember(sourceCode, unwrappedCallee.callee, layerOwner, layerEffectMethod) === "effect"
	) {
		const effectArgument = call.arguments[0];
		return (
			effectArgument !== undefined &&
			effectArgument.type !== "SpreadElement" &&
			isWithinRange(mutationNode, effectArgument)
		);
	}
	return false;
}

type IdentifierNode = ESTree.Node & { readonly type: "Identifier"; readonly name: string };

function assignmentTargetIdentifiers(target: ESTree.Node): IdentifierNode[] {
	switch (target.type) {
		case "Identifier":
			return [target];
		case "ArrayPattern":
			return target.elements.flatMap((element) =>
				element === null ? [] : assignmentTargetIdentifiers(element),
			);
		case "ObjectPattern":
			return target.properties.flatMap((property) =>
				property.type === "RestElement"
					? assignmentTargetIdentifiers(property.argument)
					: assignmentTargetIdentifiers(property.value),
			);
		case "AssignmentPattern":
			return assignmentTargetIdentifiers(target.left);
		case "RestElement":
			return assignmentTargetIdentifiers(target.argument);
		default:
			return [];
	}
}

function mutableVariableDeclaration(variable: Variable): ESTree.Node | null {
	for (const definition of variable.defs) {
		if (
			definition.type === "Variable" &&
			definition.parent?.type === "VariableDeclaration" &&
			(definition.parent.kind === "let" || definition.parent.kind === "var")
		) {
			return definition.node;
		}
	}
	return null;
}

function isDeclaredInEnclosingEffectCallback(
	sourceCode: SourceCode,
	declarationNode: ESTree.Node,
	startNode: ESTree.Node,
): boolean {
	let current: ESTree.Node | null = startNode.parent;
	while (current !== null) {
		if (isFunctionNode(current) && isEffectCallbackRegistration(sourceCode, current)) {
			if (isWithinRange(declarationNode, current)) return true;
		}
		current = current.parent;
	}
	return false;
}

function mutatesOuterLetInEffect(
	sourceCode: SourceCode,
	declarationNode: ESTree.Node,
	mutationNode: ESTree.Node,
): boolean {
	let current: ESTree.Node | null = mutationNode.parent;
	while (current !== null) {
		if (isFunctionNode(current)) {
			if (isEffectCallbackRegistration(sourceCode, current)) return false;
			if (isTrackedEffectCallback(sourceCode, current)) {
				if (isWithinRange(declarationNode, current)) return false;
				return !isDeclaredInEnclosingEffectCallback(sourceCode, declarationNode, current);
			}
		} else if (current.type === "CallExpression" && isLayerEffectBodyCall(sourceCode, current, mutationNode)) {
			if (isWithinRange(declarationNode, current)) return false;
			return !isDeclaredInEnclosingEffectCallback(sourceCode, declarationNode, current);
		}
		current = current.parent;
	}
	return false;
}

/** Disallow reassigning outer `let` variables inside Effect and Layer.effect callbacks. */
export const noMutableClosureStateInEffectRule = defineRule({
	meta: {
		type: "problem",
		docs: {
			description:
				"Disallow reassigning outer let variables inside Layer.effect, Effect.gen, Effect.sync, Effect.suspend, Effect.map, and Effect.flatMap.",
		},
		schema: [
			{
				type: "object",
				properties: { exceptPaths: { type: "array", items: { type: "string", minLength: 1 } } },
				additionalProperties: false,
			},
		],
		messages: {
			mutableClosure:
				"Reassigning outer `let` variable `{{name}}` inside an Effect workflow shares mutable closure state across runs and fibers. Use `Ref.make` with `Ref.update` / `Ref.modify` instead.",
		},
	},
	createOnce(context) {
		const checkMutation = (node: ESTree.AssignmentExpression | ESTree.UpdateExpression) => {
			if (typeof context.sourceCode.getScope !== "function") return;
			const targets = node.type === "AssignmentExpression"
				? assignmentTargetIdentifiers(node.left)
				: node.argument.type === "Identifier"
					? [node.argument]
					: [];

			for (const target of targets) {
				const variable = resolveVariable(context.sourceCode, target);
				if (variable === null) continue;
				const declaration = mutableVariableDeclaration(variable);
				if (declaration === null) continue;
				if (mutatesOuterLetInEffect(context.sourceCode, declaration, node)) {
					context.report({
						node,
						messageId: "mutableClosure",
						data: { name: target.name },
					});
					return;
				}
			}
		};

		return {
			before() {
				const options = context.options as Partial<RuleOptions> | undefined;
				const except = options?.[0]?.exceptPaths ?? [];
				return !except.some((path) => isPathWithin(context.filename, path, context.cwd));
			},
			AssignmentExpression: checkMutation,
			UpdateExpression: checkMutation,
		};
	},
});
