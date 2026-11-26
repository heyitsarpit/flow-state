import { createRuleTester } from "../../shared/test/rule-tester.ts";
import { noEntropyRule } from "./no-entropy.ts";

const tester = createRuleTester("no-entropy");

tester.run("no-entropy", noEntropyRule, {
	valid: [
		"type C = typeof Math;",
		"const random = 1;",
		"const Math = { random: () => 0.5 }; Math.random();",
		{
			code: "crypto.randomUUID();",
			filename: "/project/src/host/id.ts",
			options: [{ exceptPaths: ["/project/src/host"] }],
		},
	],
	invalid: [
		{ code: "Math.random();", errors: [{ messageId: "banned" }] },
		{ code: "globalThis.Math.random();", errors: [{ messageId: "banned" }] },
		{ code: "crypto.randomUUID();", errors: [{ messageId: "banned" }] },
		{ code: "globalThis.crypto;", errors: [{ messageId: "banned" }] },
		{ code: "window.crypto;", errors: [{ messageId: "banned" }] },
		{
			code: "Math.random();",
			filename: "/project/src/core/id.ts",
			options: [{ exceptPaths: ["/project/src/host"] }],
			errors: [{ messageId: "banned" }],
		},
	],
});
