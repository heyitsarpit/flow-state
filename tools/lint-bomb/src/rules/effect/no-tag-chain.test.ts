import { createRuleTester } from "../../shared/test/rule-tester.ts";
import { noTagChainRule } from "./no-tag-chain.ts";

const tester = createRuleTester("no-tag-chain");

tester.run("no-tag-chain", noTagChainRule, {
	valid: [
		'const g = Phase.$is("Ready")(p);',
		'const h = Phase.$is("Ready")(p) || Phase.$is("Ready")(q);',
		'const i = Account.$is("Open")(account) && Option.isSome(found);',
		'if (Phase.$is("Ready")(p)) handle(p); else fallback(p);',
		'const j = e._tag === "Start" ? 1 : 2;',
		"const k = Phase.$match(p, {});",
		'const l = a.kind === "x" || a.kind === "y";',
		'const l6 = ["x", "y"].includes(a.kind);',
		'const l7 = () => { if (Phase.$is("Ready")(p)) return 1; if (Phase.$is("Ready")(q)) return 2; return 3; };',
		'const l8 = () => { if (Phase.$is("Ready")(p)) return 1; handle(p); if (Phase.$is("Done")(p)) return 2; return 3; };',
		{
			code: 'const a = Phase.$is("Pending")(p) || Phase.$is("Running")(p);',
			filename: "/project/tests/chain.test.ts",
			options: [{ exceptPaths: ["/project/tests"] }],
		},
	],
	invalid: [
		{
			code: 'const a = Phase.$is("Pending")(p) || Phase.$is("Running")(p);',
			errors: [{ messageId: "chain" }],
		},
		{
			code: 'const b = !Delivery.$is("Queued")(d) && !Delivery.$is("Sent")(d);',
			errors: [{ messageId: "chain" }],
		},
		{
			code: 'const c = n > 0 || Phase.$is("Pending")(h.phase) || (Phase.$is("Running")(h.phase));',
			errors: [{ messageId: "chain" }],
		},
		{
			code: 'if (Delivery.$is("Queued")(row.delivery)) handle(); else if (Delivery.$is("Sent")(row.delivery)) handle();',
			errors: [{ messageId: "chain" }],
		},
		{
			code: 'const d = e._tag === "Start" || e._tag === "Stop";',
			errors: [{ messageId: "chain" }],
		},
		{
			code: 'const f = x._tag === "A" ? 1 : x._tag === "B" ? 2 : 3;',
			errors: [{ messageId: "chain" }],
		},
		{
			code: "const f2 = x._tag === `A` || x._tag === `B`;",
			errors: [{ messageId: "chain" }],
		},
		{
			code: 'if (m._tag === "Start") handle(); else if (Action.$is("Cancel")(m)) handle(); else handle();',
			errors: [{ messageId: "chain" }],
		},
		{
			code: 'const l2 = ["Pending", "Running"].includes(p._tag);',
			errors: [{ messageId: "chain" }],
		},
		{
			code: "const l3 = [`Queued`, `Sent`].includes(row.delivery._tag);",
			errors: [{ messageId: "chain" }],
		},
		{
			code: 'const l4 = () => { if (Phase.$is("Pending")(p)) return 1; if (Phase.$is("Running")(p)) return 2; return 3; };',
			errors: [{ messageId: "chain" }],
		},
		{
			code: 'const l5 = () => { if (d._tag === "Queued") return 1; if (d._tag === "Sent") return 2; return 3; };',
			errors: [{ messageId: "chain" }],
		},
		{
			code: 'const a = Phase.$is("Pending")(p) || Phase.$is("Running")(p);',
			filename: "/project/src/chain.ts",
			options: [{ exceptPaths: ["/project/tests"] }],
			errors: [{ messageId: "chain" }],
		},
	],
});
