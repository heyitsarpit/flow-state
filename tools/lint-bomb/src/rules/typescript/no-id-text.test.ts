import { createRuleTester } from "../../shared/test/rule-tester.ts";
import { noIdTextRule } from "./no-id-text.ts";

const tester = createRuleTester("no-id-text");

tester.run("no-id-text", noIdTextRule, {
	valid: [
		'const t = name.startsWith("~");',
		'const u = path.split(".");',
		"const v = id === other.id;",
		"const w = Number(count);",
		"const x = `${id}-${n}`;",
		'const y = key === "user/";',
		"const z = ids.slice(1);",
		"const who2 = account.name; const z6 = who2.slice(1);",
		"const z7 = /^~/u.test(name);",
		{
			code: 'const n = key.startsWith("user/");',
			filename: "/project/tests/id.test.ts",
			options: [{ exceptPaths: ["/project/tests"] }],
		},
	],
	invalid: [
		{
			code: 'const m = session.id.slice(session.id.lastIndexOf("-") + 1);',
			errors: [{ messageId: "text" }, { messageId: "text" }],
		},
		{ code: 'const n = key.startsWith("user/");', errors: [{ messageId: "text" }] },
		{ code: 'const p = userId.split("|")[0];', errors: [{ messageId: "text" }] },
		{ code: "const q = Number(id);", errors: [{ messageId: "text" }] },
		{ code: "const r = id === `${own}${text}`;", errors: [{ messageId: "text" }] },
		{ code: 'const s = row.key.endsWith("|");', errors: [{ messageId: "text" }] },
		{ code: "const s2 = Number.parseInt(sessionId);", errors: [{ messageId: "text" }] },
		{ code: "const s3 = +id;", errors: [{ messageId: "text" }] },
		{ code: 'const s4 = routeKey.replace("route/", "");', errors: [{ messageId: "text" }] },
		{
			code: "const { id: who } = session; const z1 = who.slice(1);",
			errors: [{ messageId: "text" }],
		},
		{
			code: 'const handle = account.key; const z2 = handle.split("/");',
			errors: [{ messageId: "text" }],
		},
		{ code: "const z3 = /^user\\//u.test(key);", errors: [{ messageId: "text" }] },
		{ code: "const z4 = /-(\\d+)$/u.exec(sessionId);", errors: [{ messageId: "text" }] },
		{ code: "const z5 = id.charCodeAt(0);", errors: [{ messageId: "text" }] },
		{
			code: 'const n = key.startsWith("user/");',
			filename: "/project/src/id.ts",
			options: [{ exceptPaths: ["/project/tests"] }],
			errors: [{ messageId: "text" }],
		},
	],
});
