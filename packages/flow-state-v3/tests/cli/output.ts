import { Formatter, Option, Predicate, Schema } from "effect";
import { manifests } from "../../fixtures/index.ts";
import { compiledOf } from "../../src/host/internals.ts";
import { cli } from "./run.ts";

/**
 * A machine's compiled form, as Flow's own tests read it.
 */
export type Compiled = ReturnType<typeof compiledOf>;

/**
 * A value as JSON text, for a test that asks whether a printed fact names it.
 */
// FLOW_STATE_ALLOW_UNKNOWN: any printed value or part of a document.
export const written = (value: unknown) => Formatter.formatJson(value);

/**
 * The one JSON document every command prints (CommandLine O3): its version, the command's leaf,
 * its status, its data (null when absent) and its ordered diagnostics, and no other member.
 */
export const Envelope = Schema.Struct({
  version: Schema.Literal(1),
  command: Schema.String,
  status: Schema.Literals(["completed", "equal", "different", "incomplete", "failed"]),
  // FLOW_STATE_ALLOW_UNKNOWN: each command's data is its own; the envelope only holds it.
  data: Schema.Unknown,
  // FLOW_STATE_ALLOW_UNKNOWN: a diagnostic's members are Diagnostics O2's, checked where read.
  diagnostics: Schema.Array(Schema.Unknown),
});

// FLOW_STATE_ALLOW_UNKNOWN: a printed document is any JSON value until the envelope decodes it.
const parsed = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

const enveloped = Schema.decodeUnknownOption(Envelope);

/**
 * The envelope a stream printed, when it printed exactly one newline-terminated JSON document that
 * holds `data` (null when absent) and decodes against {@link Envelope} with no extra member;
 * otherwise none.
 */
export const documentOf = (text: string) =>
  text.endsWith("\n")
    ? Option.flatMap(
        Option.filter(parsed(text.slice(0, -1)), (value) => Predicate.hasProperty(value, "data")),
        (value) => enveloped(value, { onExcessProperty: "error" }),
      )
    : Option.none();

/**
 * Runs `flow` over `argv` with `--format json`: its exit code, both streams, and the envelope each
 * stream printed.
 */
export const json = async (argv: ReadonlyArray<string>) => {
  const ran = await cli([...argv, "--format", "json"]);

  return { ...ran, out: documentOf(ran.stdout), err: documentOf(ran.stderr) };
};

/**
 * Names Flow makes for its own bookkeeping, which a user never writes and can pass to no API or
 * selector: store record keys, minted attempt and call ids, an owner's task numbers, a symbol's
 * description, and a closure's path inside a definition (an edge is named by its alternative's
 * place; what it computes is not).
 */
export const INTERNAL = {
  "a store record key": /\b(?:actor|work|lane|entry)\/[A-Z]/u,
  "a minted attempt or call id": /\b(?:att|call)-[0-9a-f]{16,}/u,
  "an owner's task number": /\bwork#\d+/u,
  "a symbol's description": /(?<![\w/.-])flow-state\//u,
  "a closure path":
    /\b(?:states|on)\.[\w.[\]]*\.(?:select|updateMemory|schedule|keys|restartOn|when|placeholder|payload|from|check|input|guards\[\d+\])(?![\w[])/u,
} as const;

/**
 * The kinds of internal name a text carries, each with the first line that carries it.
 */
export const internalIn = (text: string) =>
  Object.entries(INTERNAL).flatMap(([kind, pattern]) => {
    const line = text.split("\n").find((l) => pattern.test(l));

    return line === undefined ? [] : [`${kind}: ${line.slice(0, 160)}`];
  });

/**
 * A character that forges a line or moves what a reader sees, other than the newline that ends a
 * printed line: a C0 or C1 control, DEL, a line or paragraph separator, or a bidirectional
 * control.
 */
export const UNSAFE =
  // oxlint-disable-next-line eslint/no-control-regex -- the check must match every control character it forbids
  /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u;

/**
 * One node of a printed JSON document while it is walked.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a document's node is any JSON value.
type Node = unknown;

/**
 * Every object in a JSON document that carries each of `fields` as a string, in document order,
 * however the command nests them: how a test finds a graph's edges, states, schedules and
 * placements without fixing their layout.
 */
export const objectsWith = (root: Node, fields: ReadonlyArray<string>) => {
  const found: Array<Readonly<Record<string, Node>>> = [];
  const stack: Array<Node> = [root];

  while (stack.length > 0) {
    const node = stack.pop();

    if (Array.isArray(node)) {
      const items: ReadonlyArray<Node> = node;

      stack.push(...items.toReversed());
    } else if (Predicate.isObject(node) && !Predicate.isFunction(node)) {
      const record: Readonly<Record<string, Node>> = Object.fromEntries(Object.entries(node));

      if (fields.every((field) => Predicate.isString(record[field]))) found.push(record);

      stack.push(...Object.values(record).toReversed());
    }
  }

  return found;
};

/**
 * A graph's edges as its JSON prints them: each object naming its machine, the state it leaves
 * (or the machine's root), its event and its alternative's place.
 */
export const edgesOf = (data: Node) => objectsWith(data, ["machine", "from", "event", "at"]);

/**
 * Whether a JSON value lists `word` among its `markers`.
 */
export const marked = (node: Readonly<Record<string, Node>>, word: string) =>
  Array.isArray(node["markers"]) && node["markers"].includes(word);

/**
 * Every machine a fixture app lists, compiled, with its app's id.
 */
export const fixtureMachines = manifests.flatMap((m) =>
  Object.values(m.app.machines).map((entry) => ({
    app: m.app.id,
    compiled: compiledOf("machine" in entry ? entry.machine : entry),
  })),
);

/**
 * Every alternative a Compiled holds, as a graph names it: its machine, the state whose level holds
 * it (empty for the root's), its event and its place.
 */
export const alternativesOf = (compiled: Compiled) => [
  ...[...compiled.root].flatMap(([event, alternatives]) =>
    alternatives.map((alternative) => ({ event, from: "", alternative })),
  ),
  ...[...compiled.states.values()].flatMap((node) =>
    [...node.on].flatMap(([event, alternatives]) =>
      alternatives.map((alternative) => ({ event, from: node.path, alternative })),
    ),
  ),
];

/**
 * The diagrams a Mermaid document holds: each fenced `mermaid` block with the heading line above
 * it, which names the machine or app it draws.
 */
export const diagramsOf = (markdown: string) =>
  markdown
    .split("```mermaid\n")
    .slice(1)
    .map((block, i, all) => {
      const before = (i === 0 ? markdown : (all[i - 1] ?? "")).split("```mermaid\n")[0] ?? "";
      const heading = before.trimEnd().split("\n").at(-1) ?? "";

      return { heading, body: block.split("\n```")[0] ?? "" };
    });

const ID = /^[A-Za-z][A-Za-z0-9_]*$/u;

const RESERVED = new Set([
  "end",
  "state",
  "note",
  "direction",
  "class",
  "classdef",
  "click",
  "style",
  "subgraph",
  "graph",
  "flowchart",
  "linkstyle",
  "default",
]);

const isId = (id: string) => ID.test(id) && !RESERVED.has(id.toLowerCase());

// Text Mermaid prints as written: no quote, semicolon, brace, colon or hash, which end or open a
// statement or an entity.
const PLAIN = /^[^";{}:#]*$/u;

// One state diagram line and the ids it names, or none when the grammar refuses it.
const stateLine = (line: string) => {
  const tests: ReadonlyArray<readonly [RegExp, (m: RegExpExecArray) => ReadonlyArray<string>]> = [
    [/^direction (?:LR|TB|RL|BT)$/u, () => []],
    [/^state "([^"]*)" as (\S+)(?: \{)?$/u, (m) => [m[2] ?? ""]],
    [/^state (\S+) \{$/u, (m) => [m[1] ?? ""]],
    [/^\}$/u, () => []],
    [/^\[\*\] --> (\S+)$/u, (m) => [m[1] ?? ""]],
    [/^(\S+) --> \[\*\]$/u, (m) => [m[1] ?? ""]],
    [
      /^(\S+) --> (\S+)(?: : (.*))?$/u,
      (m) => (PLAIN.test(m[3] ?? "") ? [m[1] ?? "", m[2] ?? ""] : ["?"]),
    ],
    [/^(\S+) : (.*)$/u, (m) => (PLAIN.test(m[2] ?? "") ? [m[1] ?? ""] : ["?"])],
  ];

  for (const [pattern, ids] of tests) {
    const m = pattern.exec(line);

    if (m !== null) return Option.some(ids(m));
  }

  return Option.none<ReadonlyArray<string>>();
};

// One flowchart line and the ids it names, or none when the grammar refuses it.
const flowLine = (line: string) => {
  const tests: ReadonlyArray<readonly [RegExp, (m: RegExpExecArray) => ReadonlyArray<string>]> = [
    [/^(\S+)\["[^"]*"\]$/u, (m) => [m[1] ?? ""]],
    [/^(\S+) (?:-->|-\.->|==>)(?:\|"?[^"|]*"?\|)? (\S+)$/u, (m) => [m[1] ?? "", m[2] ?? ""]],
    [/^subgraph (\S+)(?: \["[^"]*"\])?$/u, (m) => [m[1] ?? ""]],
    [/^end$/u, () => []],
  ];

  for (const [pattern, ids] of tests) {
    const m = pattern.exec(line);

    if (m !== null) return Option.some(ids(m));
  }

  return Option.none<ReadonlyArray<string>>();
};

// The diagram a first line declares: a state diagram, a flowchart, or neither.
const kindOf = (head: string) => {
  if (head === "stateDiagram-v2") return "state";

  return /^flowchart (?:LR|TD|TB|RL|BT)$/u.test(head) ? "flow" : "none";
};

/**
 * What a Mermaid diagram breaks of the grammar it declares, line by line, and every node id it
 * names. A state diagram starts `stateDiagram-v2`, a flowchart `flowchart <direction>`; an id is a
 * letter then letters, digits or underscores, never a Mermaid keyword; a label is quoted or plain.
 * No Mermaid parser is installed, so this checks the subset Flow prints.
 */
export const mermaidOf = (body: string) => {
  const lines = body
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "" && !l.startsWith("%%"));

  const [head = "", ...rest] = lines;

  const kind = kindOf(head);

  const ids = new Set<string>();
  const broken: Array<string> = kind === "none" ? [head] : [];

  for (const line of kind === "none" ? [] : rest)
    Option.match((kind === "state" ? stateLine : flowLine)(line), {
      onNone: () => void broken.push(line),
      onSome: (named) => {
        for (const id of named)
          if (isId(id)) ids.add(id);
          else broken.push(line);
      },
    });

  return { kind, broken, ids };
};
