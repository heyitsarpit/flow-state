import { createRuleTester } from "../../shared/test/rule-tester.ts";
import { noClockRule } from "./no-clock.ts";

const tester = createRuleTester("no-clock");

tester.run("no-clock", noClockRule, {
	valid: [
		"export const d: Date = Object.create(null);",
		"type D = Date;",
		"const Date = { now: () => 0 }; Date.now();",
		{
			code: "Date.now();",
			filename: "/project/src/host/clock.ts",
			options: [{ exceptPaths: ["/project/src/host"] }],
		},
	],
	invalid: [
		{ code: "Date.now();", errors: [{ messageId: "banned" }] },
		{ code: "new Date();", errors: [{ messageId: "banned" }] },
		{ code: "performance.now();", errors: [{ messageId: "banned" }] },
		{ code: "globalThis.Date;", errors: [{ messageId: "banned" }] },
		{ code: "global.performance;", errors: [{ messageId: "banned" }] },
		{
			code: "Date.now();",
			filename: "/project/src/core/clock.ts",
			options: [{ exceptPaths: ["/project/src/host"] }],
			errors: [{ messageId: "banned" }],
		},
	],
});
