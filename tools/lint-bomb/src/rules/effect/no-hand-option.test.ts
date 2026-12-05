import { createRuleTester } from "../../shared/test/rule-tester.ts";
import { noHandOptionRule } from "./no-hand-option.ts";

const tester = createRuleTester("no-hand-option");

tester.run("no-hand-option", noHandOptionRule, {
	valid: [
		"const g = Option.isSome(found);",
		"const h = Option.some(1);",
		'const i = found._tag === "Ended";',
		'const j = { _tag: "Ended" };',
		'const k = found.kind === "Some";',
		'const l = { kind: "None" };',
		'expect(found._tag).toBe("Ended");',
		"expect(Option.isNone(found)).toBe(true);",
		'const m = { [tag]: "Some" };',
		{
			code: 'const a = found._tag === "Some";',
			filename: "/project/tests/wire.test.ts",
			options: [{ exceptPaths: ["/project/tests"] }],
		},
	],
	invalid: [
		{ code: 'const a = found._tag === "Some";', errors: [{ messageId: "hand" }] },
		{ code: 'const b = found._tag !== "None";', errors: [{ messageId: "hand" }] },
		{ code: 'const c = "Some" === found._tag;', errors: [{ messageId: "hand" }] },
		{ code: 'const d = found["_tag"] == "None";', errors: [{ messageId: "hand" }] },
		{ code: 'const e = { _tag: "Some", value: 1 };', errors: [{ messageId: "hand" }] },
		{ code: 'const f = { "_tag": "None" };', errors: [{ messageId: "hand" }] },
		{ code: 'expect(decode(x)._tag).toBe("None");', errors: [{ messageId: "hand" }] },
		{ code: 'expect(found._tag).toEqual("Some");', errors: [{ messageId: "hand" }] },
		{
			code: 'expect(rows).toEqual([expect.objectContaining({ _tag: "Some", value: key })]);',
			errors: [{ messageId: "hand" }],
		},
		{
			code: 'const a = found._tag === "Some";',
			filename: "/project/src/option.ts",
			options: [{ exceptPaths: ["/project/tests"] }],
			errors: [{ messageId: "hand" }],
		},
	],
});
