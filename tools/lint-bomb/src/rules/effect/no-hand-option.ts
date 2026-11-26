import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";

import { isPathWithin } from "../../shared/module-path.ts";
import { isTagMember } from "../../shared/effect/tagged-values.ts";

type RuleOptions = [{ exceptPaths?: string[] }];

const comparisons = new Set(["===", "!==", "==", "!="]);
const assertions = new Set(["toBe", "toEqual", "toStrictEqual"]);

function propertyName(node: ESTree.MemberExpression): string {
	if (node.property.type === "Identifier" && !node.computed) return node.property.name;
	if (node.property.type === "Literal") return String(node.property.value);
	return "";
}

function isOptionTag(node: ESTree.Node | null | undefined): boolean {
	if (node?.type === "Literal") return node.value === "Some" || node.value === "None";
	if (node?.type === "TemplateLiteral" && node.expressions.length === 0 && node.quasis.length === 1) {
		const value = node.quasis[0]?.value.cooked ?? node.quasis[0]?.value.raw;
		return value === "Some" || value === "None";
	}
	return false;
}

function isTagKey(node: ESTree.ObjectProperty): boolean {
	return (
		!node.computed &&
		((node.key.type === "Identifier" && node.key.name === "_tag") ||
			(node.key.type === "Literal" && node.key.value === "_tag"))
	);
}

function isTagAssertion(node: ESTree.CallExpression): boolean {
	const callee = node.callee;
	if (callee.type !== "MemberExpression" || !assertions.has(propertyName(callee))) return false;
	const subject = callee.object;
	return (
		subject.type === "CallExpression" &&
		subject.callee.type === "Identifier" &&
		subject.callee.name === "expect" &&
		isTagMember(subject.arguments[0]) &&
		isOptionTag(node.arguments[0])
	);
}

/** Read and construct Options through the `Option` module, never through `"Some"` / `"None"` `_tag` strings. */
export const noHandOptionRule = defineRule({
	meta: {
		type: "problem",
		docs: {
			description: "An Option is read and built with the Option module, never by its `_tag` string.",
		},
		schema: [
			{
				type: "object",
				properties: { exceptPaths: { type: "array", items: { type: "string", minLength: 1 } } },
				additionalProperties: false,
			},
		],
		messages: {
			hand:
				"`_tag` against \"Some\" or \"None\" is a hand-written Option. Read it with `Option.isSome`, `Option.isNone` or `Option.match`; build it with `Option.some(value)` or `Option.none()`.",
		},
	},
	createOnce(context) {
		return {
			before() {
				const options = context.options as Partial<RuleOptions> | undefined;
				const except = options?.[0]?.exceptPaths ?? [];
				return !except.some((path) => isPathWithin(context.filename, path, context.cwd));
			},
			BinaryExpression(node: ESTree.BinaryExpression) {
				if (
					comparisons.has(node.operator) &&
					((isTagMember(node.left) && isOptionTag(node.right)) ||
						(isOptionTag(node.left) && isTagMember(node.right)))
				) {
					context.report({ node, messageId: "hand" });
				}
			},
			ObjectExpression(node: ESTree.ObjectExpression) {
				for (const property of node.properties) {
					if (property.type !== "Property" || !isTagKey(property) || !isOptionTag(property.value)) continue;
					context.report({ node: property, messageId: "hand" });
				}
			},
			CallExpression(node: ESTree.CallExpression) {
				if (isTagAssertion(node)) context.report({ node, messageId: "hand" });
			},
		};
	},
});
