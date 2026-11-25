import { createRuleTester } from "../../shared/test/rule-tester.ts";
import { noHandTaggedLiteralRule } from "./no-hand-tagged-literal.ts";

const tester = createRuleTester("no-hand-tagged-literal");

tester.run("no-hand-tagged-literal", noHandTaggedLiteralRule, {
	valid: [
		'import { Data } from "effect"; type Shape = Data.TaggedEnum<{ Circle: { r: number } }>; const { Circle } = Data.taggedEnum<Shape>(); const c = Circle({ r: 1 });',
		'import { Schema } from "effect"; const Archive = Schema.TaggedUnion({ Refused: { reason: Schema.String } }); const a = Archive.cases.Refused.make({ reason: "no" });',
		'import { Schema } from "effect"; const Refused = Schema.TaggedStruct("Refused", { reason: Schema.String }); const a = Refused.make({ reason: "no" });',
		'import { Schema } from "effect"; const Refused = Schema.Struct({ _tag: Schema.Literal("Refused") });',
		'type Ready = { readonly _tag: "Ready" }; declare const value: Ready;',
		"const record = { _tag: kind, name };",
		"const record = { _tag: 1 };",
		"const record = { tag: \"Ready\" };",
		"const { _tag: tag } = value;",
		"function read({ _tag: tag }: { _tag: string }) { return tag; }",
		"const record = { [_tag]: \"Ready\" };",
		{
			code: 'const wire = { _tag: "Ready", at: 1 };',
			filename: "/project/tests/wire.test.ts",
			options: [{ exceptPaths: ["/project/tests"] }],
		},
	],
	invalid: [
		{
			code: 'const a = { _tag: "Refused", reason };',
			errors: [{ messageId: "handTagged" }],
		},
		{
			code: 'const a = { "_tag": "Refused" };',
			errors: [{ messageId: "handTagged" }],
		},
		{
			code: 'const a = { _tag: "Refused" as const, reason };',
			errors: [{ messageId: "handTagged" }],
		},
		{
			code: "const a = { _tag: `Refused`, reason };",
			errors: [{ messageId: "handTagged" }],
		},
		{
			code: 'movedAfter(memory, card, { _tag: "Refused", title, reason });',
			errors: [{ messageId: "handTagged" }],
		},
		{
			code: 'const a: Archive = { _tag: "Refused", reason } satisfies Archive;',
			errors: [{ messageId: "handTagged" }],
		},
		{
			code: 'const make = (r: string) => ({ _tag: "Refused", reason: r });',
			errors: [{ messageId: "handTagged" }],
		},
		{
			code: 'const wire = { _tag: "Ready", at: 1 };',
			filename: "/project/src/wire.ts",
			options: [{ exceptPaths: ["/project/tests"] }],
			errors: [{ messageId: "handTagged" }],
		},
	],
});
