import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";

import { isPathWithin } from "../../shared/module-path.ts";

type RuleOptions = [{ exceptPaths?: string[] }];

function unwrap(node: ESTree.Node): ESTree.Node {
	let current = node;
	while (
		current.type === "ParenthesizedExpression" ||
		current.type === "TSAsExpression" ||
		current.type === "TSSatisfiesExpression" ||
		current.type === "TSNonNullExpression"
	) {
		current = current.expression;
	}
	return current;
}

function isStringValue(node: ESTree.Node): boolean {
	const value = unwrap(node);
	if (value.type === "Literal") return typeof value.value === "string";
	return value.type === "TemplateLiteral" && value.expressions.length === 0;
}

function isTagKey(property: ESTree.ObjectProperty): boolean {
	const { key } = property;
	if (!property.computed && key.type === "Identifier") return key.name === "_tag";
	return key.type === "Literal" && key.value === "_tag";
}

/** Flag object literals that build a tagged variant by hand with a string `_tag`. */
export const noHandTaggedLiteralRule = defineRule({
	meta: {
		type: "suggestion",
		docs: {
			description: "Build tagged variants with the union's constructor, not an object literal with a string `_tag`.",
		},
		schema: [
			{
				type: "object",
				properties: { exceptPaths: { type: "array", items: { type: "string", minLength: 1 } } },
				additionalProperties: false,
			},
		],
		messages: {
			handTagged:
				"This object literal builds a tagged variant by hand. Use the union's constructor: a Data.taggedEnum constructor (`Shape.Circle({ r })`), a Schema.TaggedUnion constructor (`Union.cases.Name.make({ ... })`), or the domain's event constructor (`Machine.E.Name(...)`); if the type has no constructor yet, define it with Data.TaggedEnum + Data.taggedEnum. Hand-written `_tag` literals skip the constructor and drift from the union. Disable this line with the reason only for a constructor's own implementation, encoded wire/JSON data, or a test asserting raw/malformed input refusal.",
		},
	},
	createOnce(context) {
		let skipFile = false;
		return {
			before() {
				const options = context.options as Partial<RuleOptions> | undefined;
				const except = options?.[0]?.exceptPaths ?? [];
				skipFile = except.some((path) => isPathWithin(context.filename, path, context.cwd));
				return !skipFile;
			},
			ObjectExpression(node: ESTree.ObjectExpression) {
				for (const property of node.properties) {
					if (property.type !== "Property" || !isTagKey(property) || !isStringValue(property.value)) continue;
					context.report({ node: property, messageId: "handTagged" });
					return;
				}
			},
		};
	},
});
