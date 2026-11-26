import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";

import { isPathWithin } from "../../shared/module-path.ts";

type RuleOptions = [{ exceptPaths?: string[] }];

const cuts = new Set([
	"slice",
	"substring",
	"substr",
	"split",
	"indexOf",
	"lastIndexOf",
	"startsWith",
	"endsWith",
	"match",
	"includes",
	"replace",
	"replaceAll",
	"at",
	"charAt",
	"charCodeAt",
	"codePointAt",
	"search",
]);

const patterns = new Set(["test", "exec"]);
const parsers = new Set(["Number", "parseInt", "parseFloat"]);
const comparisons = new Set(["===", "!==", "==", "!="]);

function propertyName(node: ESTree.MemberExpression): string {
	if (node.property.type === "Identifier" && !node.computed) return node.property.name;
	if (node.property.type === "Literal") return String(node.property.value);
	return "";
}

function isIdName(name: string): boolean {
	return /^(id|key)$/u.test(name) || /[a-z](Id|Key)$/u.test(name);
}

function unwrap(node: ESTree.Node): ESTree.Node {
	return node.type === "ParenthesizedExpression" || node.type === "TSNonNullExpression"
		? unwrap(node.expression)
		: node;
}

function isIdIn(renamed: ReadonlySet<string>) {
	return (raw: ESTree.Node | null | undefined): boolean => {
		if (raw === null || raw === undefined) return false;
		const node = unwrap(raw);
		return (
			(node.type === "Identifier" && (isIdName(node.name) || renamed.has(node.name))) ||
			(node.type === "MemberExpression" && isIdName(propertyName(node)))
		);
	};
}

function renamedBy(
	node: ESTree.VariableDeclarator,
	isId: (n: ESTree.Node | null | undefined) => boolean,
): ReadonlyArray<string> {
	if (node.id.type === "Identifier") {
		return isId(node.init) && !isIdName(node.id.name) ? [node.id.name] : [];
	}
	if (node.id.type === "ObjectPattern") {
		return node.id.properties.flatMap((property) =>
			property.type === "Property" &&
			property.key.type === "Identifier" &&
			isIdName(property.key.name) &&
			property.value.type === "Identifier"
				? [property.value.name]
				: [],
		);
	}
	return [];
}

/** Store typed facts beside minted ids instead of parsing or slicing facts out of id/key text. */
export const noIdTextRule = defineRule({
	meta: {
		type: "problem",
		docs: {
			description: "No code reads a fact out of an id's or key's text; store the fact beside the id, typed.",
		},
		schema: [
			{
				type: "object",
				properties: { exceptPaths: { type: "array", items: { type: "string", minLength: 1 } } },
				additionalProperties: false,
			},
		],
		messages: {
			text: "`{{what}}` reads a fact out of an id's or key's text. Store the fact beside the id when it is minted, typed, and read that field.",
		},
	},
	createOnce(context) {
		const report = (node: ESTree.Node, what: string) =>
			context.report({ node, messageId: "text", data: { what } });
		const renamed = new Set<string>();
		const isId = isIdIn(renamed);

		return {
			before() {
				const options = context.options as Partial<RuleOptions> | undefined;
				const except = options?.[0]?.exceptPaths ?? [];
				renamed.clear();
				return !except.some((path) => isPathWithin(context.filename, path, context.cwd));
			},
			VariableDeclarator(node: ESTree.VariableDeclarator) {
				for (const name of renamedBy(node, isId)) renamed.add(name);
			},
			CallExpression(node: ESTree.CallExpression) {
				const callee = node.callee;

				if (callee.type === "MemberExpression" && cuts.has(propertyName(callee)) && isId(callee.object)) {
					report(node, `.${propertyName(callee)}`);
				}

				if (callee.type === "MemberExpression" && patterns.has(propertyName(callee)) && isId(node.arguments[0])) {
					report(node, `.${propertyName(callee)}(…)`);
				}

				const parser =
					callee.type === "Identifier"
						? callee.name
						: callee.type === "MemberExpression" &&
							  callee.object.type === "Identifier" &&
							  callee.object.name === "Number"
							? propertyName(callee)
							: "";

				if (parsers.has(parser) && isId(node.arguments[0])) report(node, `${parser}(…)`);
			},
			UnaryExpression(node: ESTree.UnaryExpression) {
				if (node.operator === "+" && isId(node.argument)) report(node, "+id");
			},
			BinaryExpression(node: ESTree.BinaryExpression) {
				if (!comparisons.has(node.operator)) return;

				const left = unwrap(node.left);
				const right = unwrap(node.right);

				if (
					(isId(left) && right.type === "TemplateLiteral" && right.expressions.length > 0) ||
					(isId(right) && left.type === "TemplateLiteral" && left.expressions.length > 0)
				) {
					report(node, "a rebuilt id");
				}
			},
		};
	},
});
