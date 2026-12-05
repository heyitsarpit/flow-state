import { createRuleTester } from "../../shared/test/rule-tester.ts";
import { requireEffectCallbackCleanupRule } from "./require-effect-callback-cleanup.ts";

const tester = createRuleTester("require-effect-callback-cleanup");

tester.run("require-effect-callback-cleanup", requireEffectCallbackCleanupRule, {
	valid: [
		'import { Effect } from "effect"; Effect.callback((resume) => Effect.sync(() => clearTimeout(id)));',
		'import { Effect } from "effect"; Effect.callback<number>((resume) => { const id = setTimeout(() => resume(Effect.succeed(1)), 10); return Effect.sync(() => clearTimeout(id)); });',
		'import { Effect } from "effect"; Effect.callback((resume) => { if (closed) { resume(Effect.void); return; } return Effect.sync(() => cleanup()); });',
		'import { Effect } from "effect"; Effect.callback(function (resume) { return Effect.void; });',
		'import * as Fx from "effect"; Fx.Effect.callback((resume) => Fx.Effect.sync(() => stop()));',
		'import { callback } from "effect/Effect"; callback((resume) => cleanupEffect);',
		'import { Effect } from "effect"; Effect.callback(registerListener);',
		'const Effect = { callback: (fn: () => void) => fn() }; Effect.callback(() => { doWork(); });',
		{
			code: 'import { Effect } from "effect"; Effect.callback((resume) => { resume(Effect.void); });',
			filename: "/project/tests/callback.test.ts",
			options: [{ exceptPaths: ["/project/tests"] }],
		},
	],
	invalid: [
		{
			code: 'import { Effect } from "effect"; Effect.callback((resume) => { resume(Effect.succeed(1)); });',
			errors: [{ messageId: "missingCleanup" }],
		},
		{
			code: 'import { Effect } from "effect"; Effect.callback<string, Error>((resume) => { subscribe(resume); return; });',
			errors: [{ messageId: "missingCleanup" }],
		},
		{
			code: 'import { Effect } from "effect"; Effect.callback(function (resume) { subscribe(resume); });',
			errors: [{ messageId: "missingCleanup" }],
		},
		{
			code: 'import { Effect } from "effect"; Effect.callback((resume) => { subscribe(() => { return Effect.void; }); });',
			errors: [{ messageId: "missingCleanup" }],
		},
		{
			code: 'import { Effect } from "effect"; Effect.callback((resume) => { if (ready) { return; } subscribe(resume); });',
			errors: [{ messageId: "missingCleanup" }],
		},
		{
			code: 'import { Effect } from "effect"; Effect.callback((resume) => { return undefined; });',
			errors: [{ messageId: "missingCleanup" }],
		},
		{
			code: 'import { Effect } from "effect"; Effect.callback((resume) => void subscribe(resume));',
			errors: [{ messageId: "missingCleanup" }],
		},
		{
			code: 'import { Effect } from "effect"; Effect.callback((resume) => resume(Effect.succeed(1)));',
			errors: [{ messageId: "missingCleanup" }],
		},
		{
			code: 'import * as Fx from "effect"; Fx.Effect.callback((resume) => { doWork(); });',
			errors: [{ messageId: "missingCleanup" }],
		},
		{
			code: 'import { callback } from "effect/Effect"; callback((resume) => { doWork(); });',
			errors: [{ messageId: "missingCleanup" }],
		},
		{
			code: "Effect.callback((resume) => { resume(Effect.void); });",
			errors: [{ messageId: "missingCleanup" }],
		},
		{
			code: 'import { Effect } from "effect"; Effect.callback((resume) => { resume(Effect.void); });',
			filename: "/project/src/callback.ts",
			options: [{ exceptPaths: ["/project/tests"] }],
			errors: [{ messageId: "missingCleanup" }],
		},
	],
});
