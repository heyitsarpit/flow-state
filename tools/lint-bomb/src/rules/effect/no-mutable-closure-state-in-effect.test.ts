import { createRuleTester } from "../../shared/test/rule-tester.ts";
import { noMutableClosureStateInEffectRule } from "./no-mutable-closure-state-in-effect.ts";

const tester = createRuleTester("no-mutable-closure-state-in-effect");

tester.run("no-mutable-closure-state-in-effect", noMutableClosureStateInEffectRule, {
	valid: [
		'import { Effect, Ref } from "effect"; const program = Effect.gen(function* () { const ref = yield* Ref.make(0); yield* Ref.update(ref, (n) => n + 1); });',
		'import { Effect } from "effect"; const program = Effect.gen(function* () { let total = 0; for (const item of items) { total += item; } return total; });',
		'import { Effect } from "effect"; const program = Effect.sync(() => { let count = 0; count++; return count; });',
		'import { Effect } from "effect"; const program = Effect.suspend(() => { let value = 1; value = 2; return Effect.succeed(value); });',
		'import { Effect } from "effect"; const program = Effect.map(eff, (x) => { let acc = x; acc += 1; return acc; });',
		'import { Effect } from "effect"; const program = Effect.flatMap(eff, (x) => { let next = x; next += 1; return Effect.succeed(next); });',
		'import { Effect } from "effect"; let value = 0; const program = Effect.gen(function* () { let value = 10; value += 1; return value; });',
		'import { Effect } from "effect"; const program = Effect.callback((resume) => { let cancelled = false; const id = setTimeout(() => { if (!cancelled) resume(Effect.void); }, 10); return Effect.sync(() => { cancelled = true; clearTimeout(id); }); });',
		'import { Effect } from "effect"; let flag = false; const program = Effect.callback((resume) => { flag = true; return Effect.void; });',
		'import { Effect } from "effect"; const box = { count: 0 }; const program = Effect.sync(() => { box.count += 1; });',
		'function plain() { let count = 0; return () => { count += 1; return count; }; }',
		'const Effect = { sync: (fn: () => void) => fn() }; let count = 0; Effect.sync(() => { count += 1; });',
		{
			code: 'import { Effect } from "effect"; let count = 0; const program = Effect.sync(() => { count += 1; });',
			filename: "/project/tests/state.test.ts",
			options: [{ exceptPaths: ["/project/tests"] }],
		},
	],
	invalid: [
		{
			code: 'import { Effect } from "effect"; let count = 0; const program = Effect.gen(function* () { count = 1; });',
			errors: [{ messageId: "mutableClosure" }],
		},
		{
			code: 'import { Effect } from "effect"; let count = 0; const program = Effect.gen(function* () { count += 1; });',
			errors: [{ messageId: "mutableClosure" }],
		},
		{
			code: 'import { Effect } from "effect"; let count = 0; const program = Effect.sync(() => { count++; });',
			errors: [{ messageId: "mutableClosure" }],
		},
		{
			code: 'import { Effect } from "effect"; let count = 0; const program = Effect.suspend(() => { --count; return Effect.succeed(count); });',
			errors: [{ messageId: "mutableClosure" }],
		},
		{
			code: 'import { Effect } from "effect"; let seen = 0; const program = Effect.map(eff, (x) => { seen += 1; return x; });',
			errors: [{ messageId: "mutableClosure" }],
		},
		{
			code: 'import { Effect, pipe } from "effect"; let seen = 0; const program = pipe(eff, Effect.flatMap((x) => { seen = x; return Effect.succeed(x); }));',
			errors: [{ messageId: "mutableClosure" }],
		},
		{
			code: 'import { Effect } from "effect"; const program = Effect.gen(function* () { let count = 0; yield* Effect.sync(() => { count += 1; }); });',
			errors: [{ messageId: "mutableClosure" }],
		},
		{
			code: 'import { Effect, Layer } from "effect"; let connected = false; const layer = Layer.effect(Svc, Effect.gen(function* () { connected = true; return svc; }));',
			errors: [{ messageId: "mutableClosure" }],
		},
		{
			code: 'import { Effect, Layer } from "effect"; let calls = 0; const layer = Layer.effect(Svc, Effect.succeed({ ping: () => { calls++; } }));',
			errors: [{ messageId: "mutableClosure" }],
		},
		{
			code: 'import { Effect, Layer } from "effect"; let calls = 0; const layer = Layer.effect(Svc)(Effect.succeed({ ping: () => { calls++; } }));',
			errors: [{ messageId: "mutableClosure" }],
		},
		{
			code: 'import { Effect } from "effect"; let a = 0; let b = 0; const program = Effect.sync(() => { [a, b] = [1, 2]; });',
			errors: [{ messageId: "mutableClosure" }],
		},
		{
			code: 'import * as Fx from "effect"; let count = 0; const program = Fx.Effect.gen(function* () { count += 1; });',
			errors: [{ messageId: "mutableClosure" }],
		},
		{
			code: 'import { sync } from "effect/Effect"; let count = 0; const program = sync(() => { count += 1; });',
			errors: [{ messageId: "mutableClosure" }],
		},
		{
			code: "let count = 0; const program = Effect.sync(() => { count += 1; });",
			errors: [{ messageId: "mutableClosure" }],
		},
		{
			code: 'import { Effect } from "effect"; let count = 0; const program = Effect.sync(() => { count += 1; });',
			filename: "/project/src/state.ts",
			options: [{ exceptPaths: ["/project/tests"] }],
			errors: [{ messageId: "mutableClosure" }],
		},
	],
});
