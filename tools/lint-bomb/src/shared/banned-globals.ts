import { defineRule } from "@oxlint/plugins";

import type { ESTree, SourceCode } from "@oxlint/plugins";

import { isPathWithin } from "./module-path.ts";
import { resolveVariable } from "./scope.ts";

type RuleOptions = [{ exceptPaths?: string[] }];

const GLOBAL_OBJECTS = new Set(["global", "globalThis", "window"]);

export type BannedGlobalSpec = {
	readonly description: string;
	readonly message: string;
	readonly globals: ReadonlyArray<string>;
	readonly properties: ReadonlyArray<readonly [object: string, property: string]>;
};

function propertyName(node: ESTree.MemberExpression): string {
	if (node.property.type === "Identifier" && !node.computed) return node.property.name;
	if (node.property.type === "Literal") return String(node.property.value);
	return "";
}

function inTypePosition(node: ESTree.Node): boolean {
	return (
		node.parent?.type === "TSTypeReference" ||
		node.parent?.type === "TSQualifiedName" ||
		node.parent?.type === "TSTypeQuery"
	);
}

function isGlobalIdentifier(sourceCode: SourceCode, identifier: ESTree.IdentifierReference): boolean {
	if (sourceCode.isGlobalReference(identifier)) return true;
	const variable = resolveVariable(sourceCode, identifier);
	return variable === null || variable.defs.length === 0;
}

function globalOwner(sourceCode: SourceCode, object: ESTree.Expression): string {
	if (object.type === "Identifier" && isGlobalIdentifier(sourceCode, object)) return object.name;

	if (
		object.type === "MemberExpression" &&
		object.object.type === "Identifier" &&
		GLOBAL_OBJECTS.has(object.object.name) &&
		isGlobalIdentifier(sourceCode, object.object)
	) {
		return propertyName(object);
	}

	return "";
}

/** Build a determinism rule that bans global identifiers and global-object members outside `exceptPaths`. */
export function defineBannedGlobalRule(spec: BannedGlobalSpec) {
	const globals = new Set(spec.globals);
	const message = `\`{{name}}\` is banned here. ${spec.message}`;

	return defineRule({
		meta: {
			type: "problem",
			docs: { description: spec.description },
			schema: [
				{
					type: "object",
					properties: { exceptPaths: { type: "array", items: { type: "string", minLength: 1 } } },
					additionalProperties: false,
				},
			],
			messages: { banned: message },
		},
		createOnce(context) {
			const report = (node: ESTree.Node, name: string) =>
				context.report({ node, messageId: "banned", data: { name } });

			return {
				before() {
					const options = context.options as Partial<RuleOptions> | undefined;
					const except = options?.[0]?.exceptPaths ?? [];
					return !except.some((path) => isPathWithin(context.filename, path, context.cwd));
				},
				Program() {
					const root = context.sourceCode.scopeManager.globalScope;
					if (root === null) return;

					const declaredGlobals = [...root.set.values()].filter((variable) => variable.defs.length === 0);
					const references = [...root.through, ...declaredGlobals.flatMap((variable) => variable.references)];
					const seen = new Set<ESTree.Node>();

					for (const { identifier } of references) {
						if (globals.has(identifier.name) && !seen.has(identifier) && !inTypePosition(identifier)) {
							seen.add(identifier);
							report(identifier, identifier.name);
						}
					}
				},
				MemberExpression(node: ESTree.MemberExpression) {
					const property = propertyName(node);

					if (
						node.object.type === "Identifier" &&
						GLOBAL_OBJECTS.has(node.object.name) &&
						isGlobalIdentifier(context.sourceCode, node.object) &&
						globals.has(property) &&
						!globals.has(node.object.name)
					) {
						report(node, `${node.object.name}.${property}`);
					}

					const owner = globalOwner(context.sourceCode, node.object);
					if (spec.properties.some(([object, name]) => object === owner && name === property)) {
						report(node, `${owner}.${property}`);
					}
				},
			};
		},
	});
}
