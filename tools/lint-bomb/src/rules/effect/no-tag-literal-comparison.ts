import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";

import { isPathWithin } from "../../shared/module-path.ts";
import { isTagMember, tagMemberFromComparison } from "../../shared/effect/tagged-values.ts";
import { isEffectValueTag } from "./no-manual-tag-comparison.ts";

type RuleOptions = [{ exceptPaths?: string[] }];

/**
 * Flag `x._tag === "Name"` and `switch (x._tag)` on any value; syntax cannot tell which union owns it.
 * An Effect value's tag is left to `no-manual-tag-comparison`, whose message names its guard, so a site reports once.
 */
export const noTagLiteralComparisonRule = defineRule({
	meta: {
		type: "suggestion",
		docs: {
			description: "Test and dispatch tagged variants with the union's `$is`, `isAnyOf` or `match`, not a `_tag` comparison.",
		},
		schema: [
			{
				type: "object",
				properties: { exceptPaths: { type: "array", items: { type: "string", minLength: 1 } } },
				additionalProperties: false,
			},
		],
		messages: {
			compare:
				"Test the variant with the union's guard: `$is(\"Name\")` from Data.taggedEnum, or `.isAnyOf([\"Name\"])` from Schema.TaggedUnion. A `_tag` string comparison is not checked against the union's cases. If the value is unknown wire data or a foreign shape, disable this line with the reason.",
			dispatch:
				"Dispatch with the union's `$match` from Data.taggedEnum or `.match` from Schema.TaggedUnion, which check that every case is handled. A `switch` on `_tag` does not.",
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
			BinaryExpression(node: ESTree.BinaryExpression) {
				const tagMember = tagMemberFromComparison(node);
				if (tagMember === undefined || isEffectValueTag(context.sourceCode, tagMember)) return;
				context.report({ node, messageId: "compare" });
			},
			SwitchStatement(node: ESTree.SwitchStatement) {
				if (!isTagMember(node.discriminant) || isEffectValueTag(context.sourceCode, node.discriminant)) return;
				context.report({ node, messageId: "dispatch" });
			},
		};
	},
});
