import { Predicate } from "effect";
import type { DetailsOf } from "./core/catalog.ts";
import type { Subject } from "./core/checks.ts";

/**
 * What to give where a value of one subject was wrong, missing or not a field.
 */
export const SUBJECT_HELP = {
  definition: "Pass the value definition({ ... }) returned.",
  machine: "Pass the value machine(definition, body) returned.",
  app: "Pass the value app({ id, machines }) returned.",
  ref: "Pass the value actorRef(machine, value) returned.",
  contract: "Pass a contract transaction({ ... }) or resource({ ... }) returned.",
  bound: "Bind a contract with contract.outcomes({ ... }).",
  state: "Use the S tokens the machine body receives.",
  history: "Use S.X.history of the machine body's tokens.",
  event: "Use the E tokens the machine body receives.",
  mapping: "Map with E.X.from(f) of the machine body's tokens.",
  action: "Use the O tokens the machine body receives.",
  activity: "Place a read with O.x.subscribe(select).",
  guard: "Use the O tokens the machine body receives.",
  send: "Write a send with send(to, event).",
  change: "Write a reaction as C.slot.change({ when, event }).",
  propChange: "Write a reaction as P.prop.change({ when, event }).",
  initial: "Start the field at a constant with Flow.initial.",
  input: "Take the field from the creator with Flow.input.",
  private: "Mark a private field with Flow.private(field).",
  uncertain: "Mark an internal event an unknown ending maps to with Flow.uncertain(fields).",
  entry: "Arm on the state's entry with Flow.entry.",
  context:
    "Declare a context slot with Flow.context(X.M.field) or Flow.context(Schema, { reads, select }).",
  memory: "Read memory through the tokens Flow made.",
  stateName: "Write a state's name as a string.",
  fragment: "Place a trait or a subroutine Flow made.",
  placement: "Place a trait with .each, .resumable() or .resetOn.",
  placed: "Place traits on a state with Flow.state(children, { traits }).",
  subroutineState: "A subroutine state names the subroutine.",
  exit: "Declare an exit with Flow.exit(fields).",
  exitTo: "Take an exit with the exits tokens the body receives.",
  callback: "Declare a callback with Flow.callback(fields).",
  raise: "Raise into a slot with E.slot.X or E.slot.X.from(f).",
  notify: "Notify the host with callbacks.x or callbacks.x.from(f).",
  emit: "Emit with emits.X(payload) or emits.X.from(f).",
  guardPort: "Fill only the guards the fragment declares.",
  optional: "Mark an optional field with Flow.optional.",
  ending: "Map to this definition's event: E.X, or E.X.from(f).",
  unknownOtherwise: "Add an otherwise handler to the unknown record: { ..., otherwise: E.Unsure }.",
  ignore: "Ignore an ending with Flow.ignore.",
  events:
    "Write events as a record of payloads: field Schemas, or Flow.uncertain(fields); {} means none.",
  states: "Write states as a list of leaf names and single-key compounds { NAME: [children] }.",
  memoryField: "Start the field with Flow.input, Flow.initial, or an optional field Schema.",
  scheduleDecl:
    "Declare a schedule as { key?: { field: Schema }, pausedBy?: [reasons], restartOn?: Schema }.",
  definitionId: "Give the definition a string id.",
  persist: "Set persist to true or false.",
  operationsCallback: "Declare operations as ({ E }) => record.",
  operations: "Return a record of contract.outcomes({ ... }) from operations.",
  emits: "Declare emits as a record of payloads: field Schemas; {} means none.",
  props: "Declare props as a record of Schemas, each with its decoding default.",
  definitionFields:
    "Declare id, states and events; a definition may also declare persist, internalEvents, memory, context, operations, schedules, traits, emits and props.",
  handlers:
    "Write a handler as a state token, an alternative { target, guard, updateMemory, actions }, or a list of them.",
  delay: 'Give a schedule a Duration input, such as "5 seconds" or { seconds: 5 }.',
  schedulePlacement:
    "Place a schedule declared on the definition as { schedule, send: E.X }, with its keys, restartOn and paused as its declaration names them.",
  filling: "Fill a slot with { input, resetOn, callbacks, guards }.",
  stateBody:
    "A state body declares on, schedules, activities and traits, a compound default and states, and a subroutine state its input, callbacks and exits.",
  machineBody:
    "A machine body declares default, on, onContext, onProps, traits and states; a fragment's body adds schedules, activities and whenAbandoned.",
  body: "Pass machine a body: ({ S, E, O }) => ({ default, on, states }).",
  setupApp: "Pass the app app({ id, machines }) returned.",
  servicesLayer: "Give services a Layer of the app's services.",
  scope: "Give the scope a string.",
  captureMs: "Give captureMs a finite number of milliseconds, 0 or more.",
  repairSlots: "Give repairSlots a positive whole number.",
  checkReplays: "Give checkReplays true or false.",
  scopeWithPersistence: "Give persistence a scope.",
  setupFields:
    "Write a setup with app and optional services, scope, persistence, repairSlots and checkReplays.",
  appFields: "Write an app as { id, machines }.",
  contextSchema:
    "Read a token, Flow.context(X.M.field), or derive: Flow.context(Schema, { reads, select }).",
  contextReads: "Name the slot's reads: { reads: { lines: Cart.M.lines } }.",
  contextSelect: "Give a derived slot select: (reads) => value.",
  contextToken: "Read a provider's X.M.field, X.S.STATE or X.state.",
  sendEvent:
    "Send the target's token, Target.E.X.from(f) or Target.E.X(payload), or a callback returning the event.",
  reactionWhen: "Write a reaction as C.slot.change({ when, event }).",
  reactionEvent: "Map to this definition's event: E.X, or E.X.from(f).",
  abandoned: "List callbacks.x.from(f) or O.x.cancel.",
  pauseReason: "Name each pause reason of a schedule once.",
  slot: "Rename the slot or the memory field: they share one namespace.",
  schedule: "Declare the schedule on the definition.",
  prop: "Give each prop a value of its declared Schema.",
  publicEvent: "Give public and internal events different names.",
  internalEvent: "Map every ending to one of the definition's internalEvents.",
  rule: "Write an invariant check function or turn({ on, check }).",
  rules:
    "Return { invariants, turns, terminals } from rules(tokens) with at least one rule or terminal.",
  terminals: "List at least one state token in terminals, each once.",
  configuration: "Fix the configuration.",
  entity: "Declare the entity with entity({ id, fields, primaryKey, version? }).",
  domain: "Declare the domain with domain(id, { ...entries }).",
  domainEntry: "Declare the entry with read(...), write(...) or listen(...).",
  domainBinding: "Bind the domain with Domain.outcomes({ ... }) in operations.",
  fieldRef: "Name a field through the record a condition or order is given.",
  inputRef: "Name an input through the input a condition is given.",
  orderTerm: "Build the term with asc(field) or desc(field).",
  entityOrder: "Build the order with Entity.order((record, { asc, desc }) => [...]).",
  instruction: "Build the instruction with Entity.patch, delete, delta or row.",
  where: "Build the condition with and, or, not, eq and the other combinators.",
} as const satisfies Record<Subject, string>;

const REMOVED_FIELD_HELP = new Map<string, string>([
  ["storage", "Use persistence on runtimeSetup and provide a Store Layer in services."],
  ["ttl", "Use staleTime and gcTime instead of ttl."],
  ["cacheTime", "Use gcTime instead of cacheTime."],
  ["onDone", "Use exits (Flow.exit) instead of onDone."],
  ["final", "Use exits (Flow.exit) instead of final."],
  ["onSuccess", "Use outcomes (contract.outcomes({ ... })) instead of onSuccess."],
  ["onError", "Use outcomes (contract.outcomes({ ... })) instead of onError."],
  ["onSettled", "Use outcomes (contract.outcomes({ ... })) instead of onSettled."],
  ["refetchInterval", "Use schedules instead of refetchInterval."],
  ["poll", "Use schedules instead of poll."],
  ["retry", "Use Effect Schedule retry inside the operation's commit or lookup instead of retry."],
  [
    "retries",
    "Use Effect Schedule retry inside the operation's commit or lookup instead of retries.",
  ],
  [
    "retryDelay",
    "Use Effect Schedule retry inside the operation's commit or lookup instead of retryDelay.",
  ],
  ["queryKey", "Use key instead of queryKey."],
  ["mutationKey", "Use key instead of mutationKey."],
  ["queryFn", "Use lookup instead of queryFn."],
  ["mutationFn", "Use commit instead of mutationFn."],
  ["views", "Use useView from flow-state/react instead of views."],
  ["registeredViews", "Use useView from flow-state/react instead of registeredViews."],
  ["actions", "Use updateMemory and effects in transition handlers instead of actions."],
  ["assign", "Use updateMemory in transition handlers instead of assign."],
  ["lease", "Leases are removed; runtime ownership and disposal replace lease."],
  ["useShallow", "Use useView selector equality instead of useShallow."],
  ["useResource", "Use useView or useActor snapshots instead of useResource."],
  ["children", "Pass child states directly or use Flow.state(children, { traits }) instead."],
]);

/**
 * Action help for an `UnknownField` diagnostic, adding the replacement when a removed field name
 * is recognized.
 */
export const unknownFieldHelp = (
  path: ReadonlyArray<string | number>,
  details: DetailsOf<"InvalidConfiguration">,
) => {
  const base = SUBJECT_HELP[details.about ?? "configuration"];
  const tail = path.at(-1);
  const field = details.name ?? (Predicate.isString(tail) ? tail : undefined);

  if (field === undefined) return base;

  if (field === "initial") {
    const hint =
      details.about === "definitionFields"
        ? "Use Flow.initial on memory fields (or default on the machine body) instead of initial."
        : "Use default instead of initial.";

    return `${hint} ${base}`;
  }

  if (field === "persist" && details.about === "setupFields")
    return `Use persistence on runtimeSetup (and persist: true on definition) instead of persist. ${base}`;

  const replacement = REMOVED_FIELD_HELP.get(field);

  return replacement === undefined ? base : `${replacement} ${base}`;
};
