import type { Code, DetailsOf, OwnDetails } from "./core/catalog.ts";
import type { CheckReason, Subject } from "./core/checks.ts";
import { SUBJECT_HELP } from "./check-subjects.ts";

/**
 * What a diagnostic says: what was found, and what to do about it.
 */
export type Message = { readonly summary: string; readonly help: string };

/**
 * A diagnostic's place: the field, identity or bound it names.
 */
export type Path = ReadonlyArray<string | number>;

/**
 * How one code's diagnostics read, from their path and details alone.
 */
export type Wording<C extends Code> = (path: Path, details: OwnDetails<C>) => Message;

/**
 * A message from its summary and its help.
 */
export const said = (summary: string, help: string) => ({ summary, help }) satisfies Message;

/**
 * A path as a message names it.
 */
export const where = (path: Path) => (path.length === 0 ? "the configuration" : path.join("."));

const FIX_CALLBACK =
  "Fix the callback the slot names; the issue clears when this source next succeeds.";

const FIX_SOURCE = "Fix the failing source; the issue clears when it next succeeds.";

type IssueFacts = Pick<DetailsOf<"GuardDefect">, "refused" | "slot">;

const slotText = (slot: IssueFacts["slot"]) =>
  slot === undefined || slot === null ? "" : ` at ${slot}`;

/**
 * An open issue's message: the source that raised it (its path's last part), its refusal and the
 * slot that failed; its help names the slot only when there is one.
 */
export const issueSaid = (
  path: Path,
  details: IssueFacts,
  help = details.slot === undefined || details.slot === null ? FIX_SOURCE : FIX_CALLBACK,
) =>
  said(
    `${String(path.at(-1) ?? "a source")} raised ${details.refused ?? "an issue"}${slotText(details.slot)}`,
    help,
  );

type Configured = DetailsOf<"InvalidConfiguration">;

// Two declared parts that share one name, by what they are.
const DUPLICATES: Partial<Record<Subject, (name: string, other: string) => Message>> = {
  stateName: (name) =>
    said(`two sibling states are named ${name}`, "Give sibling states different names."),
  publicEvent: (name) =>
    said(`${name} is both a public and an internal event`, SUBJECT_HELP.publicEvent),
  pauseReason: (name, other) =>
    said(`the schedule ${name} names the reason ${other} twice`, SUBJECT_HELP.pauseReason),
  schedulePlacement: (name) =>
    said(
      `the schedule ${name} is placed here and in a state above`,
      "Place a schedule in states that are never active together, or declare a second name.",
    ),
  slot: (name) => said(`the slot ${name} is named like a memory field`, SUBJECT_HELP.slot),
  terminals: (name) =>
    said(`the terminal state ${name} is listed twice`, "List each terminal state at most once."),
};

// What an unfilled port of a fragment is called, by what it is.
const PORT: Partial<Record<Subject, string>> = {
  exit: "exit",
  guardPort: "guard",
  placement: "reset selector",
};

const duplicate = (path: Path, { about, name, other }: Configured) =>
  (about === undefined ? undefined : DUPLICATES[about])?.(name ?? "", other ?? "") ??
  said(`${where(path)} repeats a name`, "Give each declared part its own name.");

const unfilled = ({ about, name }: Configured) => {
  const what = (about === undefined ? undefined : PORT[about]) ?? "callback";

  return said(
    `the ${what} ${name ?? ""} has no filling`,
    `Fill the ${what} where the fragment is placed.`,
  );
};

const missingSummary = (path: Path, about: Configured["about"]) => {
  if (about === "unknownOtherwise")
    return `${where(path)} is missing its required otherwise handler`;

  if (about === "terminals") return `${where(path)} is empty`;

  return `${where(path)} is missing`;
};

// The wording of each configuration check's finding.
const CHECK_MESSAGES = {
  WrongKind: (path, { about }) =>
    said(`${where(path)} is not of the kind it must be`, SUBJECT_HELP[about ?? "configuration"]),
  MissingField: (path, { about }) =>
    said(missingSummary(path, about), SUBJECT_HELP[about ?? "configuration"]),
  UnknownField: (path, { about }) =>
    said(`${where(path)} is not a field here`, SUBJECT_HELP[about ?? "configuration"]),
  ForeignToken: (path, { about }) =>
    said(
      `${where(path)} is not this definition's`,
      about === "change"
        ? "Write reactions with the C the machine body receives: C.slot.change({ when, event })."
        : "Use the tokens the machine body receives: S, E and O of this definition.",
    ),
  UnknownEvent: (path, { about, name }) =>
    about === "internalEvent"
      ? said(
          `${where(path)} maps to ${name ?? "an event"}, which this definition does not declare as an internal event`,
          SUBJECT_HELP.internalEvent,
        )
      : said(
          `${where(path)} names no event ${name ?? ""}`,
          "Name an event the definition declares.",
        ),
  UnknownState: (path, { name }) =>
    said(
      `${where(path)} names no child state ${name ?? ""}`,
      "Write bodies only for the definition's states.",
    ),
  DuplicateName: duplicate,
  InvalidName: (path, { about, name, other }) =>
    about === "stateName"
      ? said(
          `the state name ${name ?? ""} holds a dot`,
          "Rename the state without a dot: dots join state paths.",
        )
      : said(
          `the name ${name ?? where(path)} is ${other ?? "not a valid name"}`,
          "Use a nonempty name with no control characters or lone surrogates.",
        ),
  EmptyCompound: () =>
    said("a state list is empty", "Give every compound at least one child state."),
  NoSource: (path, { name }) =>
    said(
      `${name ?? where(path)} has no source`,
      "Start the field with Flow.input, Flow.initial, or make it an optional key.",
    ),
  ReservedField: (path, { name }) =>
    said(`${name ?? where(path)} declares _tag`, "Rename the field: _tag is Flow's."),
  ComputedStart: (path, { name }) =>
    said(
      `${name ?? where(path)} starts from a function`,
      "Start the field at a constant; derive a value other fields determine where it is read, or take it as an input.",
    ),
  NameCollision: (path, { name }) =>
    said(
      `the prop ${name ?? where(path)} is named like another part of the definition`,
      "Give the prop a name no memory field, state, slot, operation or emit has.",
    ),
  ControlNamedLikeEndpoint: (path, { name, other }) =>
    said(
      `${other ?? where(path)}'s control ${name ?? where(path)} is named like its endpoint ${name ?? where(path)}`,
      "Rename the control: a server's controls and endpoints share one namespace.",
    ),
  PropWithoutDefault: (path, { name }) =>
    said(
      `the prop ${name ?? where(path)} has no default`,
      "Give the prop's Schema a decoding default, with Schema.withDecodingDefaultKey.",
    ),
  PersistWithoutOutput: (path, { name }) =>
    said(
      `the persisted resource ${name ?? where(path)} declares no output`,
      "Give a resource saved on the device its output Schema, which reads its saved data back.",
    ),
  KeyOutsideInput: (path, { name, other }) =>
    said(
      `${name ?? where(path)}'s key fields ${other ?? ""} are not input fields`,
      "Key an operation only by fields of its input.",
    ),
  TwoProviders: (path, { name, other }) =>
    said(
      `${where(path)} comes from ${name ?? "one provider"}, not ${other ?? "another"}`,
      "A slot binds one provider: give the other provider's values a slot of their own.",
    ),
  DelayOutOfRange: () =>
    said(
      "a schedule's delay is not between 0 and 2^31 - 1 ms",
      "Give the schedule a finite delay of at most 2^31 - 1 ms (about 24.8 days).",
    ),
  ArmedAndDisarmed: (_, { name, other }) =>
    said(
      `${other ?? "an event"} both arms and disarms the schedule ${name ?? ""}`,
      "List an event in armOn or in disarmOn, not both.",
    ),
  ArmOnKeyed: (_, { name }) =>
    said(
      `the keyed schedule ${name ?? ""} lists armOn`,
      "A keyed schedule arms each key as it appears: drop armOn.",
    ),
  ArmOnBesideRestart: (_, { name }) =>
    said(
      `the schedule ${name ?? ""} lists an event in armOn beside restartOn`,
      "Beside restartOn, armOn may hold only Flow.entry.",
    ),
  ScheduleUndeclared: (_, { name }) =>
    said(
      `the schedule ${name ?? ""} is not declared on the definition`,
      "Declare it on the definition: schedules: { name: {} }.",
    ),
  KeysMissing: (_, { name }) =>
    said(
      `the keyed schedule ${name ?? ""} is placed without keys`,
      "Give a keyed schedule keys: ({ memory }) => [key records].",
    ),
  KeysUnexpected: (_, { name }) =>
    said(
      `the schedule ${name ?? ""} is declared without a key`,
      "Declare its key on the definition: schedules: { name: { key: { ... } } }, or drop keys.",
    ),
  RestartOnUndeclared: (_, { name }) =>
    said(
      `the schedule ${name ?? ""} declares no restartOn`,
      "Declare its selection's Schema on the definition: schedules: { name: { restartOn: Schema } }, or drop restartOn.",
    ),
  RestartOnMissing: (_, { name }) =>
    said(
      `the schedule ${name ?? ""} declares restartOn and is placed without one`,
      "Give the placement its restartOn: (input) => selection.",
    ),
  ReasonUndeclared: (_, { name, other }) =>
    said(
      `the schedule ${name ?? ""} declares no pause reason ${other ?? ""}`,
      "Name the reason in its declaration's pausedBy, or drop it.",
    ),
  ReasonMissing: (_, { name, other }) =>
    said(
      `the schedule ${name ?? ""} has no callback for its reason ${other ?? ""}`,
      "Give every declared reason its callback in paused.",
    ),
  Unfilled: (_, details) => unfilled(details),
  DuplicatePlacement: (path, { name }) =>
    said(
      `${where(path)} places ${name ?? "an operation"} where another placement of it is active too`,
      "Place the operation once on the path to each state, in the outermost state that needs it, or as one keyed .each placement.",
    ),
  VerbMismatch: (path, { name, other }) =>
    said(
      `${where(path)} asks ${name ?? "a resource"} with ${other ?? "a verb"}, but its endings map the other verb's data`,
      "Map a placed resource's data with value and a looked-up resource's with success, or ask it with the verb its mapping names.",
    ),
  KeyRequired: (path, { name }) =>
    said(
      `${where(path)} names no key of ${name ?? "a keyed write"}, so no lane can be named`,
      "Pass the key, or use the key-less member only in the handler of an ending that operation alone maps.",
    ),
  KeyOmitsInput: (path, { name, other }) =>
    said(
      `${name ?? where(path)}'s key leaves out its input field ${other ?? ""}, so two inputs that differ there share one entry`,
      "Name every input field in the resource's key.",
    ),
  LeavesPlacement: (path, { name, other }) =>
    said(
      `${where(path)} moves out of ${other ?? "the state"}, where ${name ?? "a slot"} is placed, in the turn it reaches it`,
      "Move in a later turn, or place the slot where the move does not leave it, so the work it issues is not ended in the turn that issues it.",
    ),
  ReactionUnhandled: (_, { name }) =>
    said(
      `no state handles ${name ?? ""}, the reaction's event`,
      "Handle the event in an on block of the root or of a state.",
    ),
  UnhandledEvent: (path, { name, other }) =>
    said(
      `${String(path[0] ?? "the machine")} sends ${name ?? "an event"} (${other ?? "a send"}), and no state handles it`,
      "Handle the event at the root or in a state, or stop sending it; silence UnhandledEvent for the machine to keep it.",
    ),
  StateUnreachable: (path, { name }) =>
    said(
      `no path from ${String(path[0] ?? "the machine")}'s default enters ${name ?? "the state"}`,
      "Target the state from a handler, make it a default, or remove it.",
    ),
  EventNeverProduced: (path, { name }) =>
    said(
      `${String(path[0] ?? "the machine")} handles the internal event ${name ?? ""}, which no ending, schedule, reaction or raise sends`,
      "Send the event from an ending, a schedule or a reaction, or drop its handler.",
    ),
  DuplicateReaction: (_, { name, other }) =>
    said(
      `two reactions of slot ${name ?? ""} send ${other ?? "one event"}`,
      "Write one reaction per slot and event: join their whens into one.",
    ),
  LeafHasChildren: (path, { name }) =>
    said(
      `the leaf ${name ?? where(path)} declares a default or states`,
      "Give a leaf only on and schedules.",
    ),
  DefaultNotChild: (_, { name, other }) =>
    said(
      `${name ?? "the default"} is not a direct child of ${other ?? "its state"}`,
      "Name a direct child as default.",
    ),
  MissingDefault: (path, { name }) =>
    said(`${name ?? where(path)} has no default`, "Name a direct child as default."),
  MachineTwice: (_, { name, other }) =>
    said(`the machine under ${name ?? ""} is also under ${other ?? ""}`, "List each machine once."),
  DuplicateMachineId: (_, { name, other }) =>
    said(`${name ?? ""} and ${other ?? ""} share one machine id`, "Give every machine its own id."),
  DuplicateContractId: (_, { name, other }) =>
    said(
      `${name ?? ""} and ${other ?? ""} are two contracts with one id`,
      "Give every contract its own id.",
    ),
  MissingEvents: (path, { name }) =>
    said(
      `${name ?? where(path)} has no events table`,
      "Build the machine with machine(); a Runtime runs only what it compiled.",
    ),
  BareFunction: (path, { name }) =>
    said(
      `${name ?? "the machine"} holds a function at ${where(path)} that is not a Slot`,
      "Build the machine with machine(); every closure is a named Slot.",
    ),
  MissingService: (_, { name, other }) =>
    said(
      `${other ?? "an operation"} needs the service ${name ?? ""}, which the Runtime's services lack`,
      "Provide the service in the setup's services Layer, or in the Story's fixtures.",
    ),
  PropsOnSharedActor: (path, { name }) =>
    said(
      `${name ?? where(path)} declares props, so it has no shared actors`,
      "Create its actors with createActor, which takes their props.",
    ),
  NameNeedsInput: (path, { name }) =>
    said(
      `${name ?? where(path)} has no input, so it is named by a literal string`,
      "Name the actor with a literal string, or give the machine Flow.input fields.",
    ),
  WrongProvider: (_, { name, other }) =>
    said(
      `the slot is provided by ${name ?? "another machine"}, not ${other ?? "this one"}`,
      "Wire the slot to an actor of the machine it declares.",
    ),
  FanOutNeverHandled: (path, { name, other }) =>
    said(
      `${where(path)} raises ${name ?? "an event"} into ${other ?? "a slot"}, whose fragment handles it in no state`,
      "Handle the event in the fragment, or stop raising it: the fragment skips it as Unhandled.",
    ),
  ExitUnreachable: (path, { name }) =>
    said(
      `no state the subroutine reaches from its default takes the exit ${name ?? where(path)}`,
      "Take the exit from a state the subroutine reaches, or drop the exit.",
    ),
  CancelOnOwnedLane: (path, { name }) =>
    said(
      `${where(path)} cancels ${name ?? "an operation"}, saved work of this actor's own lane, when the instance is abandoned, so the actor's disposal drops it`,
      "Cancel it in the actions of the event that abandons the work, or list it with onDispose: false.",
    ),
  AsksForever: (path, { name, other }) =>
    said(
      `${where(path)} handles ${name ?? "an ending"} of ${other ?? "an operation"} by asking it again on every path, one of them unguarded, so a failure that repeats asks forever`,
      "Give up on some path, such as after a count of tries in memory, or wait for the user or a schedule before asking again.",
    ),
  SavedNeverKept: (path, { name }) =>
    said(
      `${name ?? where(path)} is saved on the device but kept no gcTime once unheld, so its saved entry never installs`,
      "Give the resource a gcTime above 0, or do not persist it.",
    ),
  SharedTransaction: (path, { name, other }) =>
    said(
      `${name ?? "one machine"} and ${other ?? "another"} commit the transaction ${where(path)}, each on its own lane, so serialize does not order their commits`,
      "Commit it from one machine, or silence SharedTransaction for this transaction in flow.config.ts.",
    ),
  RuleNameTwice: (_, { name }) =>
    said(
      `the rule name ${name ?? ""} is used twice`,
      "Give every invariant and turns rule its own name within the machine or fragment.",
    ),
  RulesEmpty: (_, { name }) =>
    said(
      `${name ?? "the rules"} declares no invariants, turns, or terminals`,
      "Write at least one rule or terminal, or omit .rules(...).",
    ),
  RulesWrongSubject: (_, { name, other }) =>
    said(
      `rules built for ${other ?? "another definition"} cannot attach to ${name ?? "this machine"}`,
      "Attach a build from rules(D, build) only to machines of the same definition.",
    ),
  RulesDiffer: (_, { name }) =>
    said(
      `${name ?? "a machine or fragment"} appears in this run with two different rule sets`,
      "Attach one shared .rules(build) across every copy and machine of that id in the run.",
    ),
  TerminalLeft: (path, { name, other }) =>
    said(
      `terminal ${name ?? where(path)} can be left via ${other ?? "a handler"}`,
      "Remove the edge leaving the terminal state, guard it out with the terminal token, or drop the state from terminals.",
    ),
  RuleSubjectUnreachable: (_, { name, other }) =>
    said(
      `rule ${name ?? ""} watches ${other ?? "a subject"} that no reachable path reaches`,
      "Reach that state or handle that event from initial state, or remove the unreachable rule.",
    ),
  RulesBypassed: (_, { name, other }) =>
    said(
      `${name ?? "a bare value"} runs without rules while ${other ?? "another app"} runs its ruled build`,
      "Attach the ruled build where the value is constructed so every app runs with the same rules.",
    ),
  LazyHeldEagerly: (_, { name }) =>
    said(
      `lazy ${name ?? "machine"} is held by eager wiring, so its code loads at ready`,
      "Wire the slot where the feature opens, or make the entry eager.",
    ),
  LoaderNotImport: (_, { name }) =>
    said(
      `the loader of lazy ${name ?? "machine"} is not a literal import()`,
      'Write load as () => import("./module.ts"), optionally selecting an export with .then.',
    ),
  DuplicateEntityId: (_, { name }) =>
    said(
      `two entities share the id ${name ?? "the entry"} (DuplicateEntityId)`,
      "Give each entity its own id.",
    ),
  DuplicateDomainId: (_, { name }) =>
    said(
      `two domains share the id ${name ?? "the entry"} (DuplicateDomainId)`,
      "Give each domain its own id.",
    ),
  DuplicateDomainOperation: (_, { name }) =>
    said(
      `${name ?? "the entry"} is bound by more than one domain entry (DuplicateDomainOperation)`,
      "Bind each operation in one domain entry.",
    ),
  DuplicateByKeyLoader: (_, { name }) =>
    said(
      `${name ?? "the entry"} has more than one .byKey loader (DuplicateByKeyLoader)`,
      "Keep one .byKey read per entity.",
    ),
  UndeclaredEntity: (_, { name }) =>
    said(
      `${name ?? "the entry"} names an entity no domain entry declares (UndeclaredEntity)`,
      "Name the entity in the domain entry that reads or writes it.",
    ),
  GoneWithoutKey: (_, { name }) =>
    said(
      `${name ?? "the entry"} declares .gone without .byKey (GoneWithoutKey)`,
      "Give the read a .byKey loader, or drop .gone.",
    ),
  InvalidVersionField: (_, { name }) =>
    said(
      `${name ?? "the entry"}'s version is not a number, Date or bigint field outside the key (InvalidVersionField)`,
      "Name a number, Date or bigint field as the version.",
    ),
  DeleteVersionMissing: (_, { name }) =>
    said(
      `${name ?? "the entry"} deletes a versioned record without its version (DeleteVersionMissing)`,
      "Confirm the delete with the version the server answered.",
    ),
  VersionInFilter: (_, { name }) =>
    said(
      `${name ?? "the entry"} filters on the version field (VersionInFilter)`,
      "Filter on other fields; the version only orders confirmations.",
    ),
  VersionInOrder: (_, { name }) =>
    said(
      `${name ?? "the entry"} orders by the version field (VersionInOrder)`,
      "Order by other fields, ending on the primary key.",
    ),
  VersionInPatch: (_, { name }) =>
    said(
      `${name ?? "the entry"} predicts the version field (VersionInPatch)`,
      "Leave the version to the server.",
    ),
  IncompleteOrderTail: (_, { name }) =>
    said(
      `${name ?? "the entry"}'s order does not end on the primary key (IncompleteOrderTail)`,
      "End the order with the primary key's fields.",
    ),
  UncoveredReadInput: (_, { name, other }) =>
    said(
      `${name ?? "the entry"} never reads the input ${other ?? "an input"} (UncoveredReadInput)`,
      "Read every input in .where, .pagedBy, .ignoring or serverMatches.",
    ),
  UndeclaredPredictTarget: (_, { name }) =>
    said(
      `${name ?? "the entry"} predicts a record of an entity no domain entry declares (UndeclaredPredictTarget)`,
      "Declare the entity in a domain entry.",
    ),
  InvalidWriteKeySelection: (_, { name }) =>
    said(
      `${name ?? "the entry"} selects a record key the entity cannot read (InvalidWriteKeySelection)`,
      "Select the entity's primary key fields.",
    ),
  CallSiteOptimisticOnDomain: (_, { name }) =>
    said(
      `${name ?? "the entry"} is a domain write given optimistic at its call (CallSiteOptimisticOnDomain)`,
      "Predict in the domain's .predicts, not at the call.",
    ),
  DomainWriteCancelConcurrency: (_, { name }) =>
    said(
      `${name ?? "the entry"} is a domain write with cancel concurrency (DomainWriteCancelConcurrency)`,
      "Use reject, latest or serialize for a predicting write.",
    ),
  ListenRequiresEvery: (_, { name }) =>
    said(
      `${name ?? "the entry"} listens to a stream that does not deliver every item (ListenRequiresEvery)`,
      `Listen to a stream declared with delivers: "every".`,
    ),
  GuardedUnbound: (_, { name }) =>
    said(
      `${name ?? "the entry"} is guarded but no domain write binds it (GuardedUnbound)`,
      "Bind the write in a domain, or drop guarded.",
    ),
  GuardedWithoutVersion: (_, { name }) =>
    said(
      `${name ?? "the entry"} is guarded but its entity has no version (GuardedWithoutVersion)`,
      "Give the entity a version field, or drop guarded.",
    ),
  GuardedWithoutTarget: (_, { name }) =>
    said(
      `${name ?? "the entry"} is guarded but predicts no record (GuardedWithoutTarget)`,
      "Predict the record it writes, or drop guarded.",
    ),
  TwoDefaults: (path, { name }) =>
    said(
      `${name ?? where(path)} has a Schema default beside Flow.initial`,
      "Keep one default: drop the Schema's default or Flow.initial.",
    ),
  ImpureDefault: (path, { name }) =>
    said(
      `${name ?? where(path)}'s default is not a succeeded value`,
      "Give the field a constant default; a time or an id comes from an event or the Runtime.",
    ),
  IdentityFieldOptional: (path, { name }) =>
    said(
      `the input field ${name ?? where(path)} is optional, defaulted or not string-encoded`,
      "Make every input field required, default-free and string-encoded: input names the actor.",
    ),
  ReservedStateName: (path, { name }) =>
    said(
      `the state name ${name ?? where(path)} is reserved`,
      "Rename the state: is, child, history, self, __proto__ and a top-level root are Flow's.",
    ),
  UnknownNotUncertain: (_, { name, other }) =>
    said(
      `${name ?? "an operation"}'s unknown ending maps to ${other ?? "an event"}, not a Flow.uncertain event`,
      "Map unknown: to an internal event declared with Flow.uncertain.",
    ),
  SharedContract: (_, { name, other }) =>
    said(
      `${name ?? "an operation"} and ${other ?? "another"} both write one contract`,
      "Declare one write operation per write contract.",
    ),
  KeyFieldOptional: (_, { name, other }) =>
    said(
      `${name ?? "an operation"}'s key field ${other ?? ""} is optional`,
      "Make every key field of the contract's input required.",
    ),
} as const satisfies Record<CheckReason, Wording<"InvalidConfiguration">>;

/**
 * How an InvalidConfiguration reads: by the check that found it, or, for a refused turn's issue,
 * by the issue.
 */
export const configured: Wording<"InvalidConfiguration"> = (path, details) =>
  details.reason === undefined
    ? issueSaid(path, details)
    : CHECK_MESSAGES[details.reason](path, details);
