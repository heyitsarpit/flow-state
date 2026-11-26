import { createRuleTester } from "../../shared/test/rule-tester.ts";
import { noTimersRule } from "./no-timers.ts";

const tester = createRuleTester("no-timers");

tester.run("no-timers", noTimersRule, {
	valid: [
		"type T = ReturnType<typeof setTimeout>;",
		"const setTimeout = () => 1; setTimeout();",
		{
			code: "setTimeout(() => 1, 1);",
			filename: "/project/src/host/timer.ts",
			options: [{ exceptPaths: ["/project/src/host"] }],
		},
	],
	invalid: [
		{ code: "setTimeout(() => 1, 1);", errors: [{ messageId: "banned" }] },
		{ code: "clearTimeout(1);", errors: [{ messageId: "banned" }] },
		{ code: "setInterval(() => 1, 1);", errors: [{ messageId: "banned" }] },
		{ code: "queueMicrotask(() => 1);", errors: [{ messageId: "banned" }] },
		{ code: "globalThis.setTimeout;", errors: [{ messageId: "banned" }] },
		{ code: "global.setInterval;", errors: [{ messageId: "banned" }] },
		{ code: "window.queueMicrotask;", errors: [{ messageId: "banned" }] },
		{
			code: "setTimeout(() => 1, 1);",
			filename: "/project/src/core/timer.ts",
			options: [{ exceptPaths: ["/project/src/host"] }],
			errors: [{ messageId: "banned" }],
		},
	],
});
