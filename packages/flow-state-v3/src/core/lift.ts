import {
  Context,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Predicate,
  Redacted,
  Result,
  Schedule,
  Schema,
} from "effect";
import type { Finding } from "../error.ts";
import { MadeTypeId } from "../made.ts";
import { InternalsId } from "./compiled.ts";

// FLOW_STATE_ALLOW_UNKNOWN: an authored or caller value crossing a Flow boundary before it is trusted.
type Value = unknown;

type Path = ReadonlyArray<string | number>;

type PathNode =
  | { readonly kind: "root"; readonly base: Path }
  | { readonly kind: "step"; readonly parent: PathNode; readonly seg: string | number };

type MapBox = { key: Value; val: Value };

// oxlint-disable-next-line lint-bomb/no-object-type -- internal lift target for both objects and arrays
type TargetContainer = object;

type Task =
  | { readonly kind: "leave"; readonly node: WeakKey }
  | {
      readonly kind: "enter";
      readonly value: Value;
      readonly at: PathNode;
      readonly assign: (lifted: Value) => void;
    }
  | {
      readonly kind: "key";
      readonly source: WeakKey;
      readonly key: string;
      readonly at: PathNode;
      readonly target: TargetContainer;
    }
  | { readonly kind: "commitMap"; readonly target: Map<Value, Value>; readonly box: MapBox };

const CYCLE = Symbol("flow-state/cycle");

const childNode = (parent: PathNode, seg: string | number) => ({
  kind: "step" as const,
  parent,
  seg,
});

const pathOf = (node: PathNode) => {
  const segs: Array<string | number> = [];
  let cur: PathNode = node;

  while (cur.kind === "step") {
    segs.push(cur.seg);
    cur = cur.parent;
  }

  return [...cur.base, ...segs.toReversed()];
};

const isEffectOpaque = (value: WeakKey) =>
  Schema.isSchema(value) ||
  Effect.isEffect(value) ||
  Layer.isLayer(value) ||
  Context.isKey(value) ||
  Context.isContext(value) ||
  Duration.isDuration(value) ||
  Schedule.isSchedule(value) ||
  Redacted.isRedacted(value) ||
  Exit.isExit(value) ||
  Result.isResult(value);

const isJsOpaque = (value: WeakKey) =>
  Object.prototype.toString.call(value) === "[object Date]" ||
  value instanceof RegExp ||
  value instanceof Error ||
  ArrayBuffer.isView(value) ||
  value instanceof ArrayBuffer ||
  (Predicate.isObject(value) &&
    (Object.getPrototypeOf(value) === URL.prototype ||
      Object.getPrototypeOf(value) === URLSearchParams.prototype) &&
    Reflect.ownKeys(value).length === 0);

type RuntimeRecord = Readonly<Record<PropertyKey, Value>>;

const isTrustedMade = (value: RuntimeRecord) => {
  if (Object.hasOwn(value, MadeTypeId) || !(MadeTypeId in value) || !Object.isFrozen(value))
    return false;

  const desc = Object.getOwnPropertyDescriptor(value, InternalsId);

  if (desc === undefined || !("value" in desc)) return false;

  const card: Value = desc.value;

  return (
    Predicate.isObject(card) &&
    Object.isFrozen(card) &&
    Predicate.hasProperty(card, "kind") &&
    Predicate.isString(card.kind) &&
    Predicate.hasProperty(card, "owner") &&
    Predicate.isSymbol(card.owner) &&
    Predicate.hasProperty(card, "internals")
  );
};

const isOpaqueObject = (value: WeakKey) =>
  (Predicate.isObject(value) && isTrustedMade(value)) || isEffectOpaque(value) || isJsOpaque(value);

const classify = (value: Value) => {
  if (value === null || (!Predicate.isObjectOrArray(value) && !Predicate.isFunction(value)))
    return "primitive" as const;

  if (Predicate.isFunction(value)) {
    void (MadeTypeId in value);

    return "opaque" as const;
  }

  if (isOpaqueObject(value)) return "opaque" as const;

  if (Option.isOption(value))
    return Option.isSome(value) ? ("option" as const) : ("opaque" as const);

  if (value instanceof Map) return "map" as const;

  if (value instanceof Set) return "set" as const;

  return Array.isArray(value) ? ("array" as const) : ("object" as const);
};

/**
 * Failure recorded when reading an untrusted input property or Proxy trap threw.
 */
export type ReadFailure = {
  readonly finding: Finding;
  // FLOW_STATE_ALLOW_UNKNOWN: whatever reading a caller property or Proxy trap threw, kept whole.
  readonly thrown: Value;
};

/**
 * Safe copy returned by {@link lift}: every reachable property was read at most once and every cycle
 * was cut and recorded by path.
 */
export type Lifted = {
  // FLOW_STATE_ALLOW_UNKNOWN: a safe plain copy whose keys were read at most once and whose cycles were cut.
  readonly value: Value;
  readonly cycles: ReadonlyArray<Path>;
};

const readDefect = (at: PathNode, thrown: Value) => ({
  finding: { code: "Defect" as const, path: pathOf(at), details: { reason: "ReadThrew" as const } },
  thrown,
});

const isUnknownArray = (x: Value): x is ReadonlyArray<Value> => Array.isArray(x);

const readField = (source: Value, prop: string) => {
  if (Predicate.isReadonlyObject(source)) return source[prop];

  if (isUnknownArray(source)) {
    const index = +prop;

    if (Number.isInteger(index) && index >= 0 && String(index) === prop) return source[index];
  }

  return undefined;
};

const defineOwn = (target: TargetContainer, key: string, value: Value) => {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
};

const EFFECT_CLASS_BRAND_PREFIX = "~effect/Schema/Class/";

const isSafeProtoProp = (proto: RuntimeRecord, prop: PropertyKey) => {
  if (Predicate.isString(prop) && prop.startsWith(EFFECT_CLASS_BRAND_PREFIX)) return true;

  const desc = Object.getOwnPropertyDescriptor(proto, prop);

  return desc === undefined || (desc.get === undefined && desc.set === undefined);
};

const hasSafeSchemaChain = (proto: RuntimeRecord) => {
  let cur: RuntimeRecord = proto;

  for (let steps = 0; steps < 32; steps += 1) {
    if (!Reflect.ownKeys(cur).every((prop) => isSafeProtoProp(cur, prop))) return false;

    const next = Reflect.getPrototypeOf(cur);

    if (next === null || next === Object.prototype) return true;

    if (!Predicate.isReadonlyObject(next)) return false;

    cur = next;
  }

  return false;
};

const isSchemaClassProto = (proto: RuntimeRecord) => {
  const ctorDesc = Object.getOwnPropertyDescriptor(proto, "constructor");
  const ctor: Value = ctorDesc !== undefined && "value" in ctorDesc ? ctorDesc.value : undefined;

  return Predicate.isFunction(ctor) && Schema.isSchema(ctor) && hasSafeSchemaChain(proto);
};

const emptyRecordFor = (value: WeakKey) => {
  const target: Record<string, Value> = {};

  if (!Predicate.isObject(value)) return target;

  const proto = Reflect.getPrototypeOf(value);

  if (
    proto !== null &&
    proto !== Object.prototype &&
    Predicate.isReadonlyObject(proto) &&
    isSchemaClassProto(proto)
  )
    Object.setPrototypeOf(target, proto);

  return target;
};

const enqueueMap = (
  value: Map<Value, Value>,
  at: PathNode,
  assign: (lifted: Value) => void,
  ancestors: Set<WeakKey>,
  memo: WeakMap<WeakKey, Value>,
  stack: Array<Task>,
) => {
  const entries = [...value.entries()];
  const target = new Map<Value, Value>();

  memo.set(value, target);
  ancestors.add(value);
  assign(target);
  stack.push({ kind: "leave", node: value });

  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    const [k, v] = entry ?? [undefined, undefined];
    const box: MapBox = { key: undefined, val: undefined };
    const entryAt = childNode(at, i);

    stack.push(
      { kind: "commitMap", target, box },
      { kind: "enter", value: v, at: entryAt, assign: (next) => void (box.val = next) },
      { kind: "enter", value: k, at: entryAt, assign: (next) => void (box.key = next) },
    );
  }
};

const enqueueSet = (
  value: Set<Value>,
  at: PathNode,
  assign: (lifted: Value) => void,
  ancestors: Set<WeakKey>,
  memo: WeakMap<WeakKey, Value>,
  stack: Array<Task>,
) => {
  const values = [...value.values()];
  const target = new Set<Value>();

  memo.set(value, target);
  ancestors.add(value);
  assign(target);
  stack.push({ kind: "leave", node: value });

  for (let i = values.length - 1; i >= 0; i -= 1)
    stack.push({
      kind: "enter",
      value: values[i],
      at: childNode(at, i),
      assign: (v) => void target.add(v),
    });
};

const enqueueArray = (
  value: ReadonlyArray<Value>,
  at: PathNode,
  assign: (lifted: Value) => void,
  ancestors: Set<WeakKey>,
  memo: WeakMap<WeakKey, Value>,
  stack: Array<Task>,
) => {
  const len = value.length;
  const keys = Object.keys(value);
  const target: Array<Value> = [];
  target.length = len;

  memo.set(value, target);
  ancestors.add(value);
  assign(target);
  stack.push({ kind: "leave", node: value });

  for (let i = keys.length - 1; i >= 0; i -= 1) {
    const prop = keys[i];

    if (prop !== undefined) {
      const index = +prop;
      const seg = Number.isInteger(index) && index >= 0 && String(index) === prop ? index : prop;
      stack.push({ kind: "key", source: value, key: prop, at: childNode(at, seg), target });
    }
  }
};

const enqueueObject = (
  value: WeakKey,
  at: PathNode,
  assign: (lifted: Value) => void,
  ancestors: Set<WeakKey>,
  memo: WeakMap<WeakKey, Value>,
  stack: Array<Task>,
) => {
  const target = emptyRecordFor(value);
  const keys = Object.keys(value);

  memo.set(value, target);
  ancestors.add(value);
  assign(target);
  stack.push({ kind: "leave", node: value });

  for (let i = keys.length - 1; i >= 0; i -= 1) {
    const key = keys[i];

    if (key !== undefined)
      stack.push({ kind: "key", source: value, key, at: childNode(at, key), target });
  }
};

const enqueueComposite = (
  value: WeakKey,
  kind: "option" | "map" | "set" | "array" | "object",
  at: PathNode,
  assign: (lifted: Value) => void,
  ancestors: Set<WeakKey>,
  memo: WeakMap<WeakKey, Value>,
  stack: Array<Task>,
) => {
  if (kind === "option" && Option.isOption(value) && Option.isSome(value)) {
    ancestors.add(value);
    stack.push(
      { kind: "leave", node: value },
      {
        kind: "enter",
        value: value.value,
        at: childNode(at, "value"),
        assign: (v) => assign(Option.some(v)),
      },
    );

    return;
  }

  if (kind === "map" && value instanceof Map) {
    enqueueMap(value, at, assign, ancestors, memo, stack);

    return;
  }

  if (kind === "set" && value instanceof Set) {
    enqueueSet(value, at, assign, ancestors, memo, stack);

    return;
  }

  if (kind === "array" && Array.isArray(value)) {
    enqueueArray(value, at, assign, ancestors, memo, stack);

    return;
  }

  enqueueObject(value, at, assign, ancestors, memo, stack);
};

const stepEnter = (
  value: Value,
  at: PathNode,
  assign: (lifted: Value) => void,
  ancestors: Set<WeakKey>,
  memo: WeakMap<WeakKey, Value>,
  cycles: Array<Path>,
  stack: Array<Task>,
) => {
  const kind = classify(value);

  if (kind === "primitive" || kind === "opaque" || !Predicate.isObjectOrArray(value)) {
    assign(value);

    return;
  }

  if (ancestors.has(value)) {
    cycles.push(pathOf(at));
    assign(CYCLE);

    return;
  }

  if (memo.has(value)) {
    assign(memo.get(value));

    return;
  }

  enqueueComposite(value, kind, at, assign, ancestors, memo, stack);
};

const stepTask = (
  task: Task,
  setNode: (node: PathNode) => void,
  ancestors: Set<WeakKey>,
  memo: WeakMap<WeakKey, Value>,
  cycles: Array<Path>,
  stack: Array<Task>,
) => {
  switch (task.kind) {
    case "leave":
      ancestors.delete(task.node);

      return;
    case "commitMap":
      task.target.set(task.box.key, task.box.val);

      return;
    case "key": {
      setNode(task.at);
      const { target, key } = task;
      stepEnter(
        readField(task.source, key),
        task.at,
        (lifted) => defineOwn(target, key, lifted),
        ancestors,
        memo,
        cycles,
        stack,
      );

      return;
    }

    case "enter":
      setNode(task.at);
      stepEnter(task.value, task.at, task.assign, ancestors, memo, cycles, stack);

      return;
  }
};

/**
 * Reads an outside JavaScript value once into a safe copy on an explicit stack without calling
 * user functions or crashing on throwing getters, trapped Proxies, or cyclic graphs.
 */
// RETURN_TYPE: the explicit Result protocol between boundary callers and lift.
export const lift = (input: Value, at: Path = []): Result.Result<Lifted, ReadFailure> => {
  let root: Value = undefined;
  let activeNode: PathNode = { kind: "root", base: at };
  const cycles: Array<Path> = [];
  const ancestors = new Set<WeakKey>();
  const memo = new WeakMap<WeakKey, Value>();

  const stack: Array<Task> = [
    { kind: "enter", value: input, at: activeNode, assign: (v) => void (root = v) },
  ];

  const setNode = (node: PathNode) => {
    activeNode = node;
  };

  const drained = Result.try({
    try: () => {
      for (let task = stack.pop(); task !== undefined; task = stack.pop())
        stepTask(task, setNode, ancestors, memo, cycles, stack);
    },
    catch: (thrown) => readDefect(activeNode, thrown),
  });

  return Result.map(drained, () => ({ value: root, cycles }));
};
