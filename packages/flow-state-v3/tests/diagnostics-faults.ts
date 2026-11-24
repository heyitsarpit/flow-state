import type { Fault } from "./faults.ts";

const RENDER = "src/render.test.ts";

const CATALOG = "src/catalog.test.ts";

/**
 * Planted faults of diagnostics as data: the catalog, the message table and the formatters, each
 * with the tests that must catch it.
 */
export const diagnosticsFaults: ReadonlyArray<Fault> = [
  {
    name: "render-skips-escape",
    tests: [RENDER],
    says: "the formatters print a value's control characters raw",
    rule: "Diagnostics I10",
    edits: [
      {
        file: "src/render.ts",
        find: '  text.replace(UNSAFE, (char) => `\\\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);',
        replace: "  text;",
      },
    ],
  },
  {
    name: "json-leaves-c1",
    tests: [RENDER],
    says: "the JSON format leaves what JSON.stringify leaves raw: C1, the separators and bidi controls",
    rule: "Diagnostics O4",
    edits: [
      {
        file: "src/render.ts",
        find: "    return escaped(asJson({ ...encode(d), summary, help }));",
        replace: "    return asJson({ ...encode(d), summary, help });",
      },
    ],
  },
  {
    name: "render-shows-cause",
    tests: [RENDER],
    says: "renderAll prints the FlowError's Cause after its diagnostics",
    rule: "Diagnostics O3, R9",
    edits: [
      {
        file: "src/render.ts",
        find: '  return format === "json" ? `[${each.join(",")}]` : each.join(BETWEEN[format]);',
        replace:
          '  return `${format === "json" ? `[${each.join(",")}]` : each.join(BETWEEN[format])}\\n${String(error.cause)}`;',
      },
    ],
  },
  {
    name: "message-reads-outside-data",
    tests: [CATALOG],
    says: "a message reads state outside its diagnostic's data, so a diagnostic decoded elsewhere reads differently",
    rule: "Diagnostics O1",
    edits: [
      {
        file: "src/check-messages.ts",
        find: "export const said = (summary: string, help: string) => ({ summary, help }) satisfies Message;",
        replace:
          "const read = { count: 0 };\nexport const said = (summary: string, help: string) => ({ summary: `${summary} ${(read.count += 1)}`, help }) satisfies Message;",
      },
    ],
  },
  {
    name: "reason-unchecked",
    tests: [CATALOG, "tests/compile/codes.test.ts"],
    says: "a Diagnostic decodes with details its code does not name, a reason outside its closed set among them",
    rule: "Diagnostics O1",
    edits: [
      {
        file: "src/error.ts",
        find: '      fits(code, details) ? undefined : { path: ["details"], issue: "not this code\'s details" },',
        replace:
          '      fits(code, details) || code !== undefined ? undefined : { path: ["details"], issue: "not this code\'s details" },',
      },
    ],
  },
  {
    name: "old-refusal-name-kept",
    tests: ["tests/restore/old-refusal-name.test.ts"],
    says: "a saved ending's old store refusal name is read as it was written, never renamed",
    rule: "Diagnostics O1",
    edits: [
      {
        file: "src/core/vocabulary.ts",
        find: 'export const RENAMED = new Map<string, Decline>([["StorageRefused", "StorageFailure"]]);',
        replace: "export const RENAMED = new Map<string, Decline>();",
      },
    ],
  },
  {
    name: "older-work-not-rewritten",
    tests: ["tests/restore/old-refusal-name.test.ts"],
    says: "a work record of an older format is read and never written again, so its old text stays stored",
    rule: "Diagnostics O1",
    edits: [
      {
        file: "src/core/admit.ts",
        find: "    dirty: read.dirty || work.older ? [[work.key, Mark.Work({ actor })]] : [],",
        replace: "    dirty: read.dirty ? [[work.key, Mark.Work({ actor })]] : [],",
      },
    ],
  },
];
