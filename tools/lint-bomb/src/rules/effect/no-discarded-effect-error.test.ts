import { createRuleTester } from "../../shared/test/rule-tester.ts";
import { noDiscardedEffectErrorRule } from "./no-discarded-effect-error.ts";

const tester = createRuleTester("no-discarded-effect-error");

tester.run("no-discarded-effect-error", noDiscardedEffectErrorRule, {
	valid: [
		'import { Effect } from "effect"; Effect.mapError(eff, (err) => new WrappedError({ cause: err }));',
		'import { Effect, pipe } from "effect"; pipe(eff, Effect.mapError((err) => formatError(err)));',
		'import { Effect } from "effect"; Effect.catch(eff, (err) => Effect.fail(err));',
		'import { Effect } from "effect"; Effect.catchAll(eff, (err) => Effect.succeed(fallback(err)));',
		'import { Effect } from "effect"; Effect.catchCause(eff, (cause) => Effect.logError(cause));',
		'import { Effect } from "effect"; Effect.orElseSucceed(eff, (err) => fallback(err));',
		'import { Effect } from "effect"; Effect.catchTag(eff, "NotFound", (err) => Effect.succeed(err.id));',
		'import { Effect } from "effect"; pipe(eff, Effect.catchTag("NotFound", (err) => Effect.succeed(err.id)));',
		'import { Effect } from "effect"; Effect.catchTag("NotFound", () => Effect.succeed(null));',
		'import { Effect } from "effect"; Effect.catchTag(eff, "NotFound", () => Effect.succeed(null));',
		'import { Effect } from "effect"; Effect.try({ try: () => parse(raw), catch: (cause) => new ParseError({ cause }) });',
		'import { Effect } from "effect"; Effect.tryPromise({ try: () => fetch(url), catch: (cause) => new FetchError({ cause }) });',
		'import { Effect } from "effect"; Effect.try(() => parse(raw));',
		'import { Effect } from "effect"; Effect.tryPromise(() => fetch(url));',
		'promise.catch(() => fallback);',
		'const Effect = { mapError: (fn: () => unknown) => fn() }; Effect.mapError(() => "local");',
		{
			code: 'import { Effect } from "effect"; Effect.mapError(eff, () => new MyError());',
			filename: "/project/tests/error.test.ts",
			options: [{ exceptPaths: ["/project/tests"] }],
		},
	],
	invalid: [
		{
			code: 'import { Effect } from "effect"; Effect.mapError(eff, () => new MyError());',
			errors: [{ messageId: "discardedError" }],
		},
		{
			code: 'import { Effect, pipe } from "effect"; pipe(eff, Effect.mapError(() => new MyError()));',
			errors: [{ messageId: "discardedError" }],
		},
		{
			code: 'import { Effect } from "effect"; Effect.catch(eff, () => Effect.void);',
			errors: [{ messageId: "discardedError" }],
		},
		{
			code: 'import { Effect } from "effect"; Effect.catchAll(() => Effect.succeed(null));',
			errors: [{ messageId: "discardedError" }],
		},
		{
			code: 'import { Effect } from "effect"; Effect.catchCause(eff, function () { return Effect.void; });',
			errors: [{ messageId: "discardedError" }],
		},
		{
			code: 'import { Effect } from "effect"; Effect.orElseSucceed(eff, () => null);',
			errors: [{ messageId: "discardedError" }],
		},
		{
			code: 'import { Effect } from "effect"; Effect.orElseSucceed(() => []);',
			errors: [{ messageId: "discardedError" }],
		},
		{
			code: 'import { Effect } from "effect"; Effect.try({ try: () => JSON.parse(raw), catch: () => null });',
			errors: [{ messageId: "discardedError" }],
		},
		{
			code: 'import { Effect } from "effect"; Effect.tryPromise({ try: () => fetch(url), catch: function () { return new NetworkError(); } });',
			errors: [{ messageId: "discardedError" }],
		},
		{
			code: 'import * as Fx from "effect"; Fx.Effect.mapError(eff, () => new MyError());',
			errors: [{ messageId: "discardedError" }],
		},
		{
			code: 'import { mapError } from "effect/Effect"; mapError(() => new MyError());',
			errors: [{ messageId: "discardedError" }],
		},
		{
			code: "Effect.mapError(eff, () => new MyError());",
			errors: [{ messageId: "discardedError" }],
		},
		{
			code: 'import { Effect } from "effect"; Effect.mapError(eff, () => new MyError());',
			filename: "/project/src/error.ts",
			options: [{ exceptPaths: ["/project/tests"] }],
			errors: [{ messageId: "discardedError" }],
		},
	],
});
