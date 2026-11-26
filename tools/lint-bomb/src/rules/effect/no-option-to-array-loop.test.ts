import { createRuleTester } from "../../shared/test/rule-tester.ts";
import { noOptionToArrayLoopRule } from "./no-option-to-array-loop.ts";

const tester = createRuleTester("no-option-to-array-loop");

tester.run("no-option-to-array-loop", noOptionToArrayLoopRule, {
	valid: [
		'import { Option } from "effect"; if (Option.isSome(opt)) { handle(opt.value); }',
		'import { Option } from "effect"; Option.match(opt, { onNone: () => {}, onSome: (value) => handle(value) });',
		'import { Option } from "effect"; const arr = Option.toArray(opt);',
		'import { Option } from "effect"; const merged = [...Option.toArray(opt), other];',
		"for (const x of items) { handle(x); }",
		"items.forEach((x) => handle(x));",
		'const Option = { toArray: (x: unknown) => [x] }; for (const x of Option.toArray(1)) { handle(x); }',
		{
			code: 'import { Option } from "effect"; for (const x of Option.toArray(opt)) { handle(x); }',
			filename: "/project/tests/option.test.ts",
			options: [{ exceptPaths: ["/project/tests"] }],
		},
	],
	invalid: [
		{
			code: 'import { Option } from "effect"; for (const x of Option.toArray(opt)) { handle(x); }',
			errors: [{ messageId: "optionToArrayLoop" }],
		},
		{
			code: 'import { Option } from "effect"; Option.toArray(opt).forEach((x) => handle(x));',
			errors: [{ messageId: "optionToArrayLoop" }],
		},
		{
			code: 'import * as Opt from "effect/Option"; for (const x of Opt.toArray(opt)) { handle(x); }',
			errors: [{ messageId: "optionToArrayLoop" }],
		},
		{
			code: 'import * as Fx from "effect"; Fx.Option.toArray(opt).forEach((x) => handle(x));',
			errors: [{ messageId: "optionToArrayLoop" }],
		},
		{
			code: 'import { toArray } from "effect/Option"; for (const x of toArray(opt)) { handle(x); }',
			errors: [{ messageId: "optionToArrayLoop" }],
		},
		{
			code: 'import { Option } from "effect"; Option.toArray(opt)?.forEach((x) => handle(x));',
			errors: [{ messageId: "optionToArrayLoop" }],
		},
		{
			code: "for (const x of Option.toArray(opt)) { handle(x); }",
			errors: [{ messageId: "optionToArrayLoop" }],
		},
		{
			code: "Option.toArray(opt).forEach((x) => handle(x));",
			errors: [{ messageId: "optionToArrayLoop" }],
		},
		{
			code: 'import { Option } from "effect"; for (const x of Option.toArray(opt)) { handle(x); }',
			filename: "/project/src/option.ts",
			options: [{ exceptPaths: ["/project/tests"] }],
			errors: [{ messageId: "optionToArrayLoop" }],
		},
	],
});
