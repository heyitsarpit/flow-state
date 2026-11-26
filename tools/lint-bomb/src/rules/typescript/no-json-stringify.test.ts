import { createRuleTester } from "../../shared/test/rule-tester.ts";
import { noJsonStringifyRule } from "./no-json-stringify.ts";

const tester = createRuleTester("no-json-stringify");

tester.run("no-json-stringify", noJsonStringifyRule, {
	valid: [
		"JSON.parse('1');",
		"const stringify = 1;",
		"const JSON = { stringify: (x: unknown) => String(x) }; JSON.stringify(1);",
		{
			code: "JSON.stringify(1);",
			filename: "/project/src/host/wire.ts",
			options: [{ exceptPaths: ["/project/src/host"] }],
		},
	],
	invalid: [
		{ code: "JSON.stringify(1);", errors: [{ messageId: "banned" }] },
		{ code: "globalThis.JSON.stringify(1);", errors: [{ messageId: "banned" }] },
		{ code: "global.JSON.stringify(1);", errors: [{ messageId: "banned" }] },
		{
			code: "JSON.stringify(1);",
			filename: "/project/src/core/wire.ts",
			options: [{ exceptPaths: ["/project/src/host"] }],
			errors: [{ messageId: "banned" }],
		},
	],
});
