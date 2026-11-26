import { Option, Predicate, Schema } from "effect";

/**
 * The mutations of a stored text, one per item of the records' alphabet: per key, per envelope,
 * per shape node, per relation and per reference row. `Fake.storage.mutate(kind)` applies one to
 * the run's store.
 */
export const MUTATION_KINDS = [
  "deleteKey",
  "copyToOwner",
  "swapKindPrefix",
  "changeName",
  "localName",
  "formatPlusOne",
  "formatZero",
  "formatNull",
  "formatString",
  "formatFraction",
  "formatAbsent",
  "shapeChanged",
  "shapeAbsent",
  "extraField",
  "deleteField",
  "addField",
  "nullField",
  "swapType",
  "emptyCollection",
  "attemptTwice",
  "workBesideLegacy",
  "emptyLaneEntry",
  "restHoldsKey",
  "nameAbsent",
  "leafUnreadable",
  "machineUndeclared",
  "machineLazy",
] as const;

/**
 * One kind of {@link MUTATION_KINDS}.
 */
export type MutationKind = (typeof MUTATION_KINDS)[number];

type Json = Schema.Json;

type JsonObject = { readonly [name: string]: Json };

const JsonText = Schema.fromJsonString(Schema.Json);

const decoded = (text: string) => Schema.decodeUnknownOption(JsonText)(text);

const encoded = (json: Json) => Schema.encodeSync(JsonText)(json);

// The same object, so a walk finds a node by identity.
// RETURN_TYPE: a type guard narrows a JSON value to its object form.
const isObjectNode = (j: Json): j is JsonObject => Predicate.isObject(j) && !Array.isArray(j);

// A JSON value's object form, the same object, when it is one.
const objectOf = (json: Json) => Option.liftPredicate(json, isObjectNode);

// RETURN_TYPE: a type guard narrows a JSON value to its list form.
const isList = (j: Json): j is ReadonlyArray<Json> => Array.isArray(j);

// The keys the store writes back: a new text, or none to remove the key.
type Changes = ReadonlyMap<string, Option.Option<string>>;

const PREFIXES = ["actor/", "work/", "lane/", "owed/"] as const;

const SWAPPED = { "actor/": "work/", "work/": "actor/", "lane/": "owed/", "owed/": "lane/" };

// A key's kind prefix, its machine and its name: `actor/Bank/Transfers/acct-1`.
const partsOf = (key: string) =>
  Option.flatMap(Option.fromUndefinedOr(PREFIXES.find((k) => key.startsWith(k))), (kind) => {
    const rest = key.slice(kind.length).split("/");

    return rest.length >= 3
      ? Option.some({ kind, machine: rest.slice(0, 2).join("/"), name: rest.slice(2).join("/") })
      : Option.none();
  });

// Every object node of a value, depth first, the root first.
const objectsIn = (root: Json) => {
  const out: Array<JsonObject> = [];
  const stack: Array<Json> = [root];

  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    if (isList(next)) stack.push(...next.toReversed());

    const object = objectOf(next);

    if (Option.isSome(object)) {
      out.push(object.value);
      stack.push(...Object.values(object.value).toReversed());
    }
  }

  return out;
};

// The value with one object node, found by identity, replaced by what `change` makes of it.
// RETURN_TYPE: recursive: each level rebuilds its container around the changed node.
const replaced = (node: Json, at: JsonObject, change: (o: JsonObject) => Json): Json => {
  if (node === at) return change(at);

  if (isList(node)) return node.map((item) => replaced(item, at, change));

  return Option.match(objectOf(node), {
    onNone: () => node,
    onSome: (o) =>
      Object.fromEntries(Object.entries(o).map(([k, v]) => [k, replaced(v, at, change)])),
  });
};

// The first object node `pick` accepts, rewritten.
const rewriteFirst = (
  root: Json,
  pick: (o: JsonObject) => boolean,
  change: (o: JsonObject) => Option.Option<Json>,
) =>
  Option.flatMap(Option.fromUndefinedOr(objectsIn(root).find(pick)), (at) =>
    Option.map(change(at), (next) => replaced(root, at, () => next)),
  );

const without = (o: JsonObject, name: string) =>
  Object.fromEntries(Object.entries(o).filter(([k]) => k !== name));

const firstField = (o: JsonObject) => Option.fromUndefinedOr(Object.keys(o)[0]);

const nonEmpty = (value: Json) =>
  Array.isArray(value)
    ? value.length > 0
    : Option.exists(objectOf(value), (o) => Object.keys(o).length > 0);

// A value of another JSON type than the one it is.
// RETURN_TYPE: a Json value, which each branch's literal alone would narrow.
const swapped = (value: Json): Json => {
  if (Predicate.isString(value)) return 0;

  if (Predicate.isNumber(value)) return "0";

  return Array.isArray(value) ? {} : [];
};

const formatOf = (e: JsonObject) =>
  Option.filter(Option.fromUndefinedOr(e["format"]), Predicate.isNumber);

// What one kind does to one record's envelope, or none when it has nothing the kind changes.
const ENVELOPE: Partial<Record<MutationKind, (e: JsonObject) => Option.Option<Json>>> = {
  formatPlusOne: (e) => Option.map(formatOf(e), (f) => ({ ...e, format: f + 1 })),
  formatZero: (e) =>
    Option.map(
      Option.filter(formatOf(e), (f) => f !== 0),
      () => ({ ...e, format: 0 }),
    ),
  formatNull: (e) => Option.map(formatOf(e), () => ({ ...e, format: null })),
  formatString: (e) => Option.map(formatOf(e), (f) => ({ ...e, format: String(f) })),
  formatFraction: (e) => Option.map(formatOf(e), (f) => ({ ...e, format: f + 0.5 })),
  formatAbsent: (e) => Option.map(formatOf(e), () => without(e, "format")),
  shapeChanged: (e) =>
    Option.map(Option.filter(Option.fromUndefinedOr(e["shape"]), Predicate.isString), (shape) => ({
      ...e,
      shape: `${shape}x`,
    })),
  shapeAbsent: (e) => ("shape" in e ? Option.some(without(e, "shape")) : Option.none()),
  extraField: (e) => Option.some({ ...e, extra: 0 }),
};

// The first record memory a shape node mutation reaches.
const memoryOf = (o: JsonObject) =>
  Option.filter(objectOf(o["memory"] ?? null), (m) => Object.keys(m).length > 0);

const inMemory = (change: (memory: JsonObject) => Option.Option<Json>) => (root: Json) =>
  rewriteFirst(
    root,
    (o) => Option.isSome(memoryOf(o)),
    (holder) =>
      Option.map(Option.flatMap(memoryOf(holder), change), (memory) => ({ ...holder, memory })),
  );

// A slot's provider reference: `{ machine, name }`.
const isReference = (o: JsonObject) => Predicate.isString(o["machine"]) && "name" in o;

const inReference = (change: (reference: JsonObject) => Json) => (root: Json) =>
  rewriteFirst(root, isReference, (r) => Option.some(change(r)));

const BODY: Partial<Record<MutationKind, (root: Json) => Option.Option<Json>>> = {
  deleteField: inMemory((m) => Option.map(firstField(m), (f) => without(m, f))),
  addField: inMemory((m) => Option.some({ ...m, "~added": 0 })),
  nullField: inMemory((m) => Option.map(firstField(m), (f) => ({ ...m, [f]: null }))),
  swapType: inMemory((m) =>
    Option.map(firstField(m), (f) => ({ ...m, [f]: swapped(m[f] ?? null) })),
  ),
  emptyCollection: (root) =>
    rewriteFirst(
      root,
      (o) => Object.values(o).some(nonEmpty),
      (o) =>
        Option.map(
          Option.fromUndefinedOr(Object.keys(o).find((k) => nonEmpty(o[k] ?? null))),
          (k) => ({ ...o, [k]: Array.isArray(o[k]) ? [] : {} }),
        ),
    ),
  // One minted id in two places: the memory's first two strings both hold it.
  attemptTwice: inMemory((m) => {
    const [first, second] = Object.keys(m).filter((k) => Predicate.isString(m[k]));

    return first === undefined || second === undefined
      ? Option.none()
      : Option.some({ ...m, [first]: "att-0-1", [second]: "att-0-1" });
  }),
  // A lane entry whose three parts are empty: a slot's baselines gain one.
  emptyLaneEntry: (root) =>
    rewriteFirst(
      root,
      (o) => Option.isSome(objectOf(o["baselines"] ?? null)),
      (o) =>
        Option.map(objectOf(o["baselines"] ?? null), (baselines) => ({
          ...o,
          baselines: { ...baselines, "": { operation: "", key: "", attempt: "" } },
        })),
    ),
  // A reference's rest holds one of its key fields.
  restHoldsKey: inReference((r) => ({ ...r, rest: { name: r["name"] ?? null } })),
  nameAbsent: inReference((r) => without(r, "name")),
  leafUnreadable: (root) =>
    rewriteFirst(
      root,
      (o) => Option.isSome(objectOf(o["seen"] ?? null)),
      (o) => Option.some({ ...o, seen: { value: { "~unreadable": [] } } }),
    ),
  machineUndeclared: inReference((r) => ({ ...r, machine: "Undeclared/Machine" })),
  // A reference to the app's machine spelled as a lazy entry's id.
  machineLazy: inReference((r) => ({
    ...r,
    machine: `${Option.getOrElse(Option.filter(Option.fromUndefinedOr(r["machine"]), Predicate.isString), () => "")}~lazy`,
  })),
};

const KEYS: Partial<
  Record<
    MutationKind,
    (key: string, text: string, all: ReadonlyMap<string, string>) => Option.Option<Changes>
  >
> = {
  deleteKey: (key) => Option.some(new Map([[key, Option.none()]])),
  copyToOwner: (key, text) =>
    Option.map(
      partsOf(key),
      (p) => new Map([[`${p.kind}${p.machine}/${p.name}-copy`, Option.some(text)]]),
    ),
  swapKindPrefix: (key, text) =>
    Option.map(
      partsOf(key),
      (p) =>
        new Map([
          [key, Option.none()],
          [`${SWAPPED[p.kind]}${key.slice(p.kind.length)}`, Option.some(text)],
        ]),
    ),
  changeName: (key, text) =>
    Option.map(
      partsOf(key),
      (p) =>
        new Map([
          [key, Option.none()],
          [`${p.kind}${p.machine}/${p.name}x`, Option.some(text)],
        ]),
    ),
  localName: (key, text) =>
    Option.map(
      partsOf(key),
      (p) =>
        new Map([
          [key, Option.none()],
          [`${p.kind}${p.machine}/~1`, Option.some(text)],
        ]),
    ),
  // A work record of the identity beside its actor record, with a format no writer emits.
  workBesideLegacy: (key, _, all) =>
    Option.flatMap(
      Option.filter(
        partsOf(key),
        (p) => p.kind === "actor/" && !all.has(`work/${p.machine}/${p.name}`),
      ),
      (p) =>
        Option.some(
          new Map([
            [
              `work/${p.machine}/${p.name}`,
              Option.some(encoded({ body: {}, format: 0, shape: "" })),
            ],
          ]),
        ),
    ),
};

// What one kind changes in one record: by its key, or in its decoded text.
// RETURN_TYPE: the Changes the key and text kinds both give.
const changedIn = (
  kind: MutationKind,
  key: string,
  text: string,
  all: ReadonlyMap<string, string>,
): Option.Option<Changes> => {
  const byKey = KEYS[kind];

  if (byKey !== undefined) return byKey(key, text, all);

  const envelope = ENVELOPE[kind];
  const body = BODY[kind];

  const next = Option.flatMap(decoded(text), (json) =>
    envelope === undefined
      ? Option.flatMap(Option.fromUndefinedOr(body), (change) => change(json))
      : Option.flatMap(objectOf(json), envelope),
  );

  return Option.map(
    Option.filter(Option.map(next, encoded), (t) => t !== text),
    (t) => new Map([[key, Option.some(t)]]),
  );
};

/**
 * What one mutation does to a store's records: each key it writes with its new text, or none to
 * remove it; none when no record has what the kind changes. Records are tried in key order, the
 * first one the kind changes is changed, and no other.
 */
export const mutated = (kind: MutationKind, records: ReadonlyMap<string, string>) =>
  Option.firstSomeOf(
    [...records]
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([key, text]) => changedIn(kind, key, text, records)),
  );
