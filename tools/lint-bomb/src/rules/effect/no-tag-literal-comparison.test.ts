import { createRuleTester } from "../../shared/test/rule-tester.ts";
import { noTagLiteralComparisonRule } from "./no-tag-literal-comparison.ts";

const tester = createRuleTester("no-tag-literal-comparison");

tester.run("no-tag-literal-comparison", noTagLiteralComparisonRule, {
	valid: [
		'const isRefused = Archive.isAnyOf(["Refused"]); isRefused(value);',
		'const { $is } = Data.taggedEnum<Shape>(); $is("Circle")(value);',
		"Archive.match(value, { Refused: () => 1, Kept: () => 2 });",
		'if (value.status === "Ready") handle(value);',
		"if (value._tag === other._tag) handle(value);",
		"if (value._tag === name) handle(value);",
		"const tag = value._tag;",
		'import { Option } from "effect"; Option.some(1)._tag === "Some";',
		'import { Exit } from "effect"; const exit = Exit.succeed(1); switch (exit._tag) { case "Success": break; }',
		'switch (value.kind) { case "a": break; }',
		{
			code: 'if (wire._tag === "Ready") handle(wire);',
			filename: "/project/tests/wire.test.ts",
			options: [{ exceptPaths: ["/project/tests"] }],
		},
	],
	invalid: [
		{ code: 'if (value._tag === "Refused") handle(value);', errors: [{ messageId: "compare" }] },
		{ code: 'if (value._tag !== "Refused") handle(value);', errors: [{ messageId: "compare" }] },
		{ code: 'if ("Refused" === value["_tag"]) handle(value);', errors: [{ messageId: "compare" }] },
		{ code: 'items.filter((item) => item._tag === "Kept");', errors: [{ messageId: "compare" }] },
		{
			code: 'import { Effect } from "effect"; Effect.catch((error) => error._tag === "NotFound" ? recover : fail);',
			errors: [{ messageId: "compare" }],
		},
		{
			code: 'switch (value._tag) { case "Refused": break; case "Kept": break; }',
			errors: [{ messageId: "dispatch" }],
		},
		{
			code: 'if (wire._tag === "Ready") handle(wire);',
			filename: "/project/src/wire.ts",
			options: [{ exceptPaths: ["/project/tests"] }],
			errors: [{ messageId: "compare" }],
		},
	],
});
