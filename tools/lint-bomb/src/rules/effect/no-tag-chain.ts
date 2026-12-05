import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";

import { isPathWithin } from "../../shared/module-path.ts";

type RuleOptions = [{ exceptPaths?: string[] }];

const comparisons = new Set(["===", "!==", "==", "!="]);

function propertyName(node: ESTree.MemberExpression): string {
	if (node.property.type === "Identifier" && !node.computed) return node.property.name;
	if (node.property.type === "Literal") return String(node.property.value);
	return "";
}

function isString(node: ESTree.Node | null | undefined): boolean {
	return (
		(node?.type === "Literal" && typeof node.value === "string") ||
		(node?.type === "TemplateLiteral" && node.expressions.length === 0)
	);
}

function subjectOf(node: ESTree.Node, text: (n: ESTree.Node) => string): string | undefined {
	if (node.type === "ParenthesizedExpression") return subjectOf(node.expression, text);
	if (node.type === "UnaryExpression" && node.operator === "!") return subjectOf(node.argument, text);

	if (
		node.type === "CallExpression" &&
		node.callee.type === "CallExpression" &&
		node.callee.callee.type === "MemberExpression" &&
		propertyName(node.callee.callee) === "$is" &&
		isString(node.callee.arguments[0]) &&
		node.arguments[0] !== undefined
	) {
		return text(node.arguments[0]);
	}

	if (node.type === "BinaryExpression" && comparisons.has(node.operator)) {
		const read = isString(node.right) ? node.left : isString(node.left) ? node.right : undefined;
		if (read?.type === "MemberExpression" && propertyName(read) === "_tag") return text(read.object);
	}

	return undefined;
}

function operands(node: ESTree.Node): ReadonlyArray<ESTree.Node> {
	if (node.type === "LogicalExpression" && (node.operator === "||" || node.operator === "&&")) {
		return [...operands(node.left), ...operands(node.right)];
	}
	if (node.type === "ParenthesizedExpression") return operands(node.expression);
	return [node];
}

function ladder(node: ESTree.IfStatement): ReadonlyArray<ESTree.Node> {
	return node.alternate?.type === "IfStatement" ? [node.test, ...ladder(node.alternate)] : [node.test];
}

function ternaries(node: ESTree.ConditionalExpression): ReadonlyArray<ESTree.Node> {
	return node.alternate.type === "ConditionalExpression"
		? [node.test, ...ternaries(node.alternate)]
		: [node.test];
}

function leaves(node: ESTree.Node): boolean {
	return (
		node.type === "ReturnStatement" ||
		node.type === "ThrowStatement" ||
		(node.type === "BlockStatement" && node.body.length > 0 && leaves(node.body[node.body.length - 1]!))
	);
}

function earlyReturns(body: ReadonlyArray<ESTree.Node>): ReadonlyArray<ReadonlyArray<ESTree.IfStatement>> {
	const runs: Array<Array<ESTree.IfStatement>> = [[]];
	for (const statement of body) {
		if (statement.type === "IfStatement" && statement.alternate === null && leaves(statement.consequent)) {
			runs[runs.length - 1]!.push(statement);
		} else if (runs[runs.length - 1]!.length > 0) {
			runs.push([]);
		}
	}
	return runs.filter((run) => run.length > 1);
}

function repeatedSubject(subjects: ReadonlyArray<string | undefined>): string | undefined {
	const seen = new Set<string>();
	for (const subject of subjects) {
		if (subject === undefined) continue;
		if (seen.has(subject)) return subject;
		seen.add(subject);
	}
	return undefined;
}

/** Decide a closed set of tags by `$match` or a table keyed by tag, never by a chain of tag tests. */
export const noTagChainRule = defineRule({
	meta: {
		type: "problem",
		docs: {
			description: "A value's tag is decided by `$match` or a table keyed by tag, never by a chain of tag tests.",
		},
		schema: [
			{
				type: "object",
				properties: { exceptPaths: { type: "array", items: { type: "string", minLength: 1 } } },
				additionalProperties: false,
			},
		],
		messages: {
			chain:
				"Two tests of `{{subject}}`'s tag in one chain leave every other tag to a default. Use `$match`, or a table `satisfies Record<Tag, …>`, so a new tag must be decided.",
		},
	},
	createOnce(context) {
		const text = (node: ESTree.Node) => context.sourceCode.getText(node);

		const check = (node: ESTree.Node, tests: ReadonlyArray<ESTree.Node>) => {
			const subject = repeatedSubject(tests.map((test) => subjectOf(test, text)));
			if (subject !== undefined) context.report({ node, messageId: "chain", data: { subject } });
		};

		return {
			before() {
				const options = context.options as Partial<RuleOptions> | undefined;
				const except = options?.[0]?.exceptPaths ?? [];
				return !except.some((path) => isPathWithin(context.filename, path, context.cwd));
			},
			LogicalExpression(node: ESTree.LogicalExpression) {
				let parent = node.parent;
				while (parent?.type === "ParenthesizedExpression") parent = parent.parent;
				if (parent?.type === "LogicalExpression" && (parent.operator === "||" || parent.operator === "&&")) {
					return;
				}
				check(node, operands(node));
			},
			IfStatement(node: ESTree.IfStatement) {
				if (node.parent?.type === "IfStatement" && node.parent.alternate === node) return;
				check(node, ladder(node));
			},
			BlockStatement(node: ESTree.BlockStatement) {
				for (const run of earlyReturns(node.body)) {
					check(
						run[1]!,
						run.map((statement) => statement.test),
					);
				}
			},
			CallExpression(node: ESTree.CallExpression) {
				const callee = node.callee;
				const [read] = node.arguments;
				if (
					callee.type === "MemberExpression" &&
					propertyName(callee) === "includes" &&
					callee.object.type === "ArrayExpression" &&
					callee.object.elements.length > 1 &&
					callee.object.elements.every((element) => isString(element)) &&
					read?.type === "MemberExpression" &&
					propertyName(read) === "_tag"
				) {
					context.report({ node, messageId: "chain", data: { subject: text(read.object) } });
				}
			},
			ConditionalExpression(node: ESTree.ConditionalExpression) {
				if (node.parent?.type === "ConditionalExpression" && node.parent.alternate === node) return;
				check(node, ternaries(node));
			},
		};
	},
});
