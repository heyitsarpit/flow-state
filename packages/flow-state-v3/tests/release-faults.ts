import type { Fault } from "./faults.ts";

// A fault with one edit.
const fault = (
  name: string,
  rule: string,
  tests: ReadonlyArray<string>,
  says: string,
  file: string,
  find: string,
  replace: string,
) => ({ name, rule, tests, says, edits: [{ file, find, replace }] });

/**
 * Wrong runtimes for release versions: the stamp a record carries, the fate of every key across a
 * release (kept, not persisted, reset) and their exits, and the one format number.
 */
export const releaseFaults: ReadonlyArray<Fault> = [
  fault(
    "stamp-admits",
    "Records R19, I13",
    ["tests/transfers/releases.test.ts", "tests/wizard/releases.test.ts"],
    "a position whose stamp is another definition's is reset by its stamp, though it reads",
    "src/core/admit.ts",
    "  Result.match(resolvePosition(machines, compiled, named.actor, named.input, position.body), {",
    '  Result.match(\n    Option.exists(position.shape, (s) => s !== stampOf(compiled))\n      ? Result.fail(Fate.Reset({ why: "State", detail: "stamp" }))\n      : resolvePosition(machines, compiled, named.actor, named.input, position.body),\n    {',
  ),
  fault(
    "stamp-missing",
    "Records R19",
    [
      "tests/transfers/releases.test.ts",
      "tests/wizard/releases.test.ts",
      "tests/restore/record-shapes.test.ts",
    ],
    "a record is written with no stamp of the definition that wrote it",
    "src/core/record.ts",
    "        onSome: (stamp) => ({ body, format: FORMAT, shape: stamp }),",
    "        onSome: () => ({ body, format: FORMAT }),",
  ),
  fault(
    "kept-reported-undecodable",
    "Records Fates Kept(Newer), Kept(Orphan), S10",
    ["tests/transfers/releases.test.ts", "tests/sign-in/releases.test.ts"],
    "a record kept by design (a newer build's, an undeclared machine's) is reported RecordUndecodable",
    "src/core/admit.ts",
    '      if (why === "Newer" || why === "Orphan") return "RecordKept";',
    '      if (why === "Newer" || why === "Orphan") return "RecordUndecodable";',
  ),
  fault(
    "newer-work-read-alone",
    "Records I11, Stage 1 row 4",
    ["tests/transfers/releases.test.ts"],
    "only the newer key of a group is kept, and the rest of the group is neither read nor kept",
    "src/core/record-structure.ts",
    '      for (const key of keys) kept.set(key, Fate.Kept({ why: "Newer", detail: "format" }));',
    '      for (const key of raw.newer) kept.set(key, Fate.Kept({ why: "Newer", detail: "format" }));',
  ),
  fault(
    "persist-off-read",
    "Records R8, Fates Kept(NotPersisted)",
    [
      "tests/wizard/releases.test.ts",
      "tests/transfers/releases.test.ts",
      "tests/chat/releases.test.ts",
    ],
    "a machine declared with persist: false reads the records an earlier build saved",
    "src/core/admit.ts",
    "  if (compiled === undefined || !compiled.persist || Option.isNone(named)) {",
    "  if (compiled === undefined || Option.isNone(named)) {",
  ),
  {
    name: "persist-off-rewritten",
    rule: "Records R8, I4, I12",
    tests: [
      "tests/wizard/releases.test.ts",
      "tests/transfers/releases.test.ts",
      "tests/chat/releases.test.ts",
    ],
    says: "a machine declared with persist: false is saved, over the records an earlier build left",
    edits: [
      {
        file: "src/core/tx.ts",
        find: "    machines.get(actor.machine)?.persist === true &&",
        replace: "    machines.get(actor.machine) !== undefined &&",
      },
      {
        file: "src/core/fate.ts",
        find: 'export const keepsBytes = (fate: Fate) => !Fate.$is("Reset")(fate);',
        replace:
          'export const keepsBytes = (fate: Fate) =>\n  !Fate.$is("Reset")(fate) && !(Fate.$is("Kept")(fate) && fate.why === "NotPersisted");',
      },
    ],
  },
  fault(
    "notpersisted-forget-keeps",
    "Records Fates Kept(NotPersisted), Actors R21",
    ["tests/wizard/releases.test.ts"],
    "forget of an identity of a machine no longer persisted leaves the records the boot kept",
    "src/core/incarnations.ts",
    "        Option.filter(parseKey(record), (key) => ownerText(key.owner) === actorKey(actor)),",
    '        Option.filter(\n          parseKey(record),\n          (key) =>\n            ownerText(key.owner) === actorKey(actor) &&\n            tx.world().kept.get(record)?.detail !== "persist: false",\n        ),',
  ),
  fault(
    "dispose-clears-kept",
    "Records I4, I11, Fates Kept(Newer)",
    ["tests/transfers/releases.test.ts"],
    "a plain dispose lets go of the position's kept fate, so a fresh ensure writes over a newer group",
    "src/core/incarnations.ts",
    "        (f) => !keepsBytes(f),",
    "        () => true,",
  ),
  fault(
    "hold-forgotten-per-part",
    "Actors R21",
    ["tests/transfers/releases.test.ts"],
    "forget reports one HoldForgotten for a carried contract, however many holds it kept",
    "src/core/incarnations.ts",
    "    return Array.from({ length: Math.max(count, 1) }, () => operation);",
    "    return [operation];",
  ),
  fault(
    "added-slot-heard",
    "Records R15 (slots rows), Turn R22",
    ["tests/sign-in/releases.test.ts"],
    "a slot a later release added is heard as a change at the restore, firing its reaction",
    "src/core/context.ts",
    "        : (started[at] ?? Option.none()),",
    "        : Option.none(),",
  ),
  fault(
    "shape-changed-without-format",
    "Records R12, I15",
    ["src/core/record-format.test.ts"],
    "a work record's Shape gains a member while FORMAT stays",
    "src/core/record-shape.ts",
    "  rows: Schema.Array(Row),\n",
    "  rows: Schema.Array(Row),\n  note: Schema.optionalKey(Schema.String),\n",
  ),
  fault(
    "stamp-reads-code-names",
    "Records R19, Q4",
    ["tests/restore/stamp-builds.test.ts"],
    "a stamp signs a function's name, which a minified build renames",
    "src/core/stamp.ts",
    '    Result.try({ try: () => Schema.toJsonSchemaDocument(codec), catch: () => "opaque" }),',
    '    Result.try({\n      try: () => [Schema.toJsonSchemaDocument(codec), stampOf.name],\n      catch: () => "opaque",\n    }),',
  ),
];
