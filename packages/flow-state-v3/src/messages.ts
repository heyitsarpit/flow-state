import { Schema } from "effect";
import {
  type Code,
  type DetailsOf,
  type StorageFailureReason,
  StorageReason,
} from "./core/catalog.ts";
import {
  configured,
  issueSaid,
  type Message,
  type Path,
  said,
  where,
  type Wording,
} from "./check-messages.ts";
import { SUBJECT_HELP } from "./check-subjects.ts";
import { INSPECTION_MESSAGES } from "./inspect-messages.ts";

export type { Message, Path, Wording } from "./check-messages.ts";

const STORE = {
  quota: "the store is full",
  closed: "the store was closed under the Runtime",
  aborted: "the store gave up the batch",
  failed: "the store failed",
  fenced: "another tab of the app owns its saved data now",
} as const satisfies Record<StorageReason, string>;

// A reason the store gave, so the store was called.
const isStoreReason = Schema.is(StorageReason);

const FROM_NEW_RUNTIME = "Nothing was deleted; forget it from a new Runtime once it has booted.";

// Why a forget called no store, and what to do.
const UNFORGOTTEN = {
  unbooted: { why: "the Runtime never booted", help: FROM_NEW_RUNTIME },
  unloaded: {
    why: "the store did not load them at boot",
    help: "Check the boot's StorageFailure; forget them from a new Runtime once the store loads.",
  },
  unsaved: {
    why: "the disposal's own writes were not confirmed",
    help: "Check the store's earlier StorageFailure or StorageSilent; nothing was deleted, so forget them from a new Runtime once the store answers.",
  },
  overdue: { why: "its work outlived the disposal bound", help: FROM_NEW_RUNTIME },
  late: {
    why: "forget was asked after the close had passed it",
    help: "Pass forget: true on the first dispose call.",
  },
  stopped: {
    why: "a defect stopped the Runtime and its close passed the forget before it was asked",
    help: FROM_NEW_RUNTIME,
  },
} as const satisfies Record<
  Exclude<StorageFailureReason, StorageReason>,
  { why: string; help: string }
>;

const storage: Wording<"StorageFailure"> = (path, details) => {
  if (details.refused !== undefined)
    return issueSaid(
      path,
      details,
      "Check the store; the issue clears when this source next succeeds.",
    );

  if (!isStoreReason(details.reason))
    return said(
      `dispose did not forget the scope's records: ${UNFORGOTTEN[details.reason].why}`,
      UNFORGOTTEN[details.reason].help,
    );

  if (path[0] === "dispose" && path[1] === "forget")
    return said(
      `the store did not delete the scope's records: ${STORE[details.reason]}`,
      "The saved data may still be there; forget it from a new Runtime once the store answers.",
    );

  if (path[0] === "services")
    return said(
      "persistence is on, but the services provide no Store",
      "Provide a Store Layer in the setup's services, such as layerIndexedDb() from flow-state/persistence.",
    );

  return said(
    STORE[details.reason],
    "Check the store; Flow retries the work it owes once the store answers.",
  );
};

type Unread = DetailsOf<"RecordKept">;

// How a record the boot did not read reads, by its code and its fate.
const unreadSaid = (path: Path, details: Unread, what: string) =>
  said(
    `the saved record of ${String(path.at(-1) ?? "an actor")} ${what}${details.detail === undefined ? "" : ` (${details.detail})`}`,
    details.fate === "Reset"
      ? "Ensure the actor to start it fresh; its first save replaces the record."
      : "The record is kept byte for byte: a build that reads it reads it again, and forget removes it.",
  );

type DefectDetails = DetailsOf<"Defect">;

// How each kind of defect reads.
const DEFECT = {
  OperationsThrew: () =>
    said(
      "the operations callback threw",
      "Fix the operations callback; what it threw is this error's cause.",
    ),
  BodyThrew: () =>
    said("the machine body threw", "Fix the machine body; what it threw is this error's cause."),
  CallFailed: (path, { name }) =>
    said(
      `${name ?? where(path)} failed on a value no check refused`,
      "Pass the values this call's type names; the cause on this error is what failed.",
    ),
  ReadThrew: (path) =>
    said(
      `${where(path)} failed when it was read`,
      "Pass the value Flow made; this one throws when it is read.",
    ),
  ListenerThrew: (path, { name }) =>
    said(
      `a listener of ${name ?? where(path)} threw`,
      "Fix the listener; what it threw is this error's cause.",
    ),
  ServicesFailed: () =>
    said(
      "the services Layer failed to build",
      "Fix the failing service; its cause is on this error.",
    ),
  CommandDied: () =>
    said(
      "the command failed on a defect in the project's code or in Flow",
      "Run the project's Stories with the test runner to see what threw.",
    ),
} as const satisfies Record<
  NonNullable<DefectDetails["reason"]>,
  (path: Path, details: DefectDetails) => Message
>;

// How each failed cleanup reads: one cleanup each, so no count.
const CLEANUP = {
  Closing: (path) =>
    said(
      `a cleanup failed as the Runtime closed, in its ${String(path[1] ?? "work")}`,
      "Fix the failing cleanup; its cause is on this error.",
    ),
  RunEnded: () =>
    said(
      "a cleanup failed as the Effect runPromise ran ended",
      "Fix the failing cleanup; its cause is on this error.",
    ),
  AfterDispose: () =>
    said(
      "a cleanup failed after dispose stopped waiting for it",
      "Fix the failing cleanup; its cause is on this error.",
    ),
} as const satisfies Record<
  NonNullable<DetailsOf<"CleanupFailed">["reason"]>,
  (path: Path) => Message
>;

const INPUTS = {
  InputRefused: (path, { name, other }) =>
    said(
      `the input field ${name ?? ""} of ${other ?? where(path)} is missing or refused by its Schema`,
      "Give the input field a value its Schema accepts.",
    ),
  InputUnencodable: (path, { name }) =>
    said(
      `the input of ${name ?? where(path)} has no encoded form, so it cannot name an actor`,
      "Name the actor by values JSON can hold: no non-finite number, lone surrogate or cycle.",
    ),
  PropsRefused: (path, { name, other }) =>
    said(
      `${other ?? "a call"} gives ${name ?? where(path)} a value its Schema refuses, or no such prop`,
      SUBJECT_HELP.prop,
    ),
} as const satisfies Record<DetailsOf<"SchemaValidation">["reason"], Wording<"SchemaValidation">>;

const FOREIGN = {
  NotInApp: (path, { name, owner }) =>
    said(
      `${name ?? where(path)} is not a machine of this ${owner ?? "Runtime"}'s app`,
      "Use refs of the machines this app lists.",
    ),
  OtherRuntime: () =>
    said(
      "the handle belongs to another Runtime",
      "Use a handle from this Runtime, or name the actor with its ref.",
    ),
  ProviderNotInApp: (path, { name }) =>
    said(
      `${where(path)} is wired to a ${name ?? "machine"} that is not this Runtime's app's`,
      "Wire context to refs of the machines this Runtime's app lists.",
    ),
} as const satisfies Record<DetailsOf<"ForeignActorRef">["reason"], Wording<"ForeignActorRef">>;

const USAGE = {
  UnknownStory: (_, { name }) =>
    said(`no Story has the id ${name ?? ""}`, "Name a Story flow story list names."),
  UnknownMachine: (_, { name }) =>
    said(`no machine has the id ${name ?? ""}`, "Name a machine of the config's apps."),
  AmbiguousMachine: (_, { name, other }) =>
    said(
      `the machine id ${name ?? ""} is in more than one app: ${other ?? ""}`,
      "Pass --app with one of those apps.",
    ),
  Arguments: () =>
    said(
      "the command's arguments are not valid",
      "Run flow --help for the commands and their flags.",
    ),
  UnknownCheckpoint: (_, { name, other }) =>
    said(
      `the Story has no checkpoint named "${name ?? ""}"; it has: ${other ?? "none"}`,
      "Pass one of the Story's checkpoint names to --at.",
    ),
  TraceOutput: (_, { name }) =>
    said(
      name ?? "the trace output is refused",
      "Give --trace-output a file, --overwrite beside it.",
    ),
} as const satisfies Record<DetailsOf<"InvalidUsage">["reason"], Wording<"InvalidUsage">>;

const FROM_ROOT = "Run the CLI from the project's root, or give --project-root.";

const CONFIG_LOAD = {
  Missing: (_, { name }) => said(`the project root has no ${name ?? "flow.config.ts"}`, FROM_ROOT),
  NotLoaded: (_, { name }) =>
    said(`${name ?? "a module"} did not load`, "Fix the module so it imports on its own."),
  NotAConfig: () =>
    said(
      "flow.config.ts does not export a defineConfig result as its default",
      "Export defineConfig({ apps, stories }) as the default.",
    ),
  Unreadable: () =>
    said("flow.config.ts could not be read", "Make the config's apps and stories plain values."),
  GlobUnreadable: (_, { name, other }) =>
    other === undefined
      ? said(`the glob ${name ?? ""} could not be read`, "List globs of readable folders.")
      : said(
          `${name ?? "a path"} could not be read while matching the glob ${other}`,
          "Make the project root and every file a glob matches readable, links included.",
        ),
  GlobEmpty: (_, { name }) =>
    said(`the glob ${name ?? ""} matches no file`, "List globs that match Story files."),
  OutsideRoot: (_, { name }) =>
    said(
      `${name ?? "a file"} is outside the project root`,
      "List only files under the project root.",
    ),
  ForeignStory: (_, { name }) =>
    said(
      `the Story ${name ?? ""} is listed under an app it does not run`,
      "List each Story under the app it runs.",
    ),
  DuplicateStory: (_, { name }) =>
    said(`two Stories have the id ${name ?? ""}`, "Give every Story its own id."),
  NoStory: () => said("flow.config.ts lists no Story", "List the Story files of each app."),
} as const satisfies Record<DetailsOf<"ConfigLoadFailed">["reason"], Wording<"ConfigLoadFailed">>;

/**
 * Flow's one message table: how each code's diagnostics read, from their path and details alone.
 *
 * **Details**
 *
 * A diagnostic stores no sentence; its `summary` and `help` are read from here, so every fact a
 * message prints is in its data, and a diagnostic decoded elsewhere reads the same.
 */
export const MESSAGES: { readonly [C in Code]: Wording<C> } = {
  SchemaValidation: (path, details) => INPUTS[details.reason](path, details),
  InvalidConfiguration: configured,
  InvariantViolation: (_, { name }) =>
    said(
      `Flow broke one of its own rules${name === undefined ? "" : `: ${name}`}`,
      "This is a fault in Flow, not in the app; report it with the steps that led here.",
    ),
  Defect: (path, details) =>
    details.reason === undefined ? issueSaid(path, details) : DEFECT[details.reason](path, details),
  GuardDefect: issueSaid,
  CleanupFailed: (path, details) =>
    details.reason === undefined
      ? issueSaid(
          path,
          details,
          "Fix the failing cleanup; the issue clears when this source next succeeds.",
        )
      : CLEANUP[details.reason](path),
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
  RuntimeNotReady: (path, { call }) =>
    said(
      `${call ?? where(path)} before the Runtime is ready`,
      "Await runtime.ready() before using the Runtime.",
    ),
  RuntimeDisposed: (path, { reason, call }) =>
    reason === "Stopped"
      ? said(
          `${call ?? where(path)} after the Runtime stopped on a defect`,
          "Create a new Runtime; dispose() returns the defect that stopped this one.",
        )
      : said(`${call ?? where(path)} after dispose()`, "Create a new Runtime after disposal."),
  ConflictingActorRef: (path, { name }) =>
    said(
      `${name ?? where(path)} is live with other context`,
      "Name one identity with one context: drop the ref's override or use another identity.",
    ),
  ForeignActorRef: (path, details) => FOREIGN[details.reason](path, details),
  MissingContextProvider: (path, { name, other }) =>
    said(
      `no provider is wired for the context slot ${name ?? where(path)} of ${other ?? "its machine"}`,
      "Wire the slot in the machine's app entry, or in the ref's context.",
    ),
  ContextCycle: (path, { name, other }) =>
    said(
      `the context of ${name ?? where(path)} reaches ${other ?? "an actor"} again`,
      "Make context flow one way: no actor may provide, directly or not, to its own provider.",
    ),
  BlockedByDependents: (path, { name, other }) =>
    said(
      `${name ?? where(path)} provides context to ${other ?? "live consumers"}`,
      "Dispose its consumers first.",
    ),
  EntryMismatch: (path, { name, other }) =>
    said(
      `the lazy entry ${name ?? where(path)} was given ${other ?? "another machine"}`,
      "Load the machine whose definition id is the entry's id, from one module only.",
    ),
  EntryLoadFailed: (path, { name, other }) =>
    said(
      `the lazy entry ${name ?? where(path)} did not load: ${other ?? "its import rejected"}`,
      "Check that the entry's import() resolves in this build.",
    ),
  InvalidEvent: (path, { reason, name, other }) =>
    reason === "PayloadRefused"
      ? said(
          `E.${name ?? where(path)} was given a payload its Schema refuses`,
          "Give the event a payload of its declared fields.",
        )
      : said(
          `${name ?? where(path)} is not a public event of ${other ?? "this machine"} with a valid payload`,
          "Send a public event of this machine with a payload its Schema accepts.",
        ),
  RecordUndecodable: (path, details) => unreadSaid(path, details, "could not be read"),
  RecordShapeChanged: (path, details) =>
    unreadSaid(path, details, "was written by another definition and could not be read"),
  RecordKept: (path, details) =>
    unreadSaid(
      path,
      details,
      "is kept unread: a newer build or a machine this app does not declare wrote it",
    ),
  RecordNotPersisted: (path, details) =>
    unreadSaid(path, details, "is of a machine no longer persisted"),
  SharedContract: (_, { name, first, contract }) =>
    said(
      `${name ?? "an operation"} and ${first ?? "another"} both write ${contract ?? "one contract"}`,
      "Declare one write operation per write contract.",
    ),
  InvalidKey: (_, { name, other }) =>
    said(
      `the key given to ${name ?? "a read"} has no valid form${other === undefined ? "" : ` at its field ${other}`}`,
      "Give every key field a value its Schema encodes: a finite number, a string with no lone surrogate.",
    ),
  KeyFieldOptional: (_, { name, other }) =>
    said(
      `${name ?? "an operation"}'s key field ${other ?? ""} is optional`,
      "Make every key field of the contract's input required.",
    ),
  UserClosure: (path, details) =>
    details.slot === undefined || details.slot === null
      ? issueSaid(path, details, "Fix the callback; what it placed stays placed meanwhile.")
      : issueSaid(
          path,
          details,
          "Fix the callback the slot names; what it placed stays placed meanwhile.",
        ),
  SelectedNoKey: (path, details) =>
    said(
      `${String(path.at(-1) ?? "a placement")}'s select${details.slot === undefined || details.slot === null ? "" : ` at ${details.slot}`} named no key, so nothing is placed`,
      "Give the placement a `when` to stand it down, or return a key from its select.",
    ),
  ReleaseOverdue: (path, details) =>
    details.refused === undefined
      ? said(
          "the Runtime's work was still closing one disposal bound after its core ended",
          "Make each cleanup and call stop when interrupted; a later failure goes to the host's report.",
        )
      : issueSaid(
          path,
          details,
          "Make the read's lookup stop when interrupted; the issue clears when the call ends.",
        ),
  StorageFailure: storage,
  InvalidUsage: (path, details) => USAGE[details.reason](path, details),
  InvalidArtifactOperand: (_, { name, other }) =>
    said(`the artifact has no ${other ?? "selection"} ${name ?? ""}`, "Pick one its trace names."),
  ConfigLoadFailed: (path, details) => CONFIG_LOAD[details.reason](path, details),
  OutputFailed: () => said("the CLI could not write its output", "Check that stdout is open."),
  RunFailed: (path) =>
    path[0] === "story"
      ? said(
          `the Story ${String(path[1] ?? "")} did not finish its run`,
          "Run the Story with the test runner to see what failed.",
        )
      : said(
          "the Effect runPromise ran did not succeed",
          "Read the cause on this error: the Effect failed, died or was interrupted.",
        ),
  UnencodableValue: (path, { name }) =>
    said(
      `${name ?? where(path)} holds a value with no encoded form, so it was not saved`,
      "Keep memory to values JSON can hold.",
    ),
  FieldDropped: (path, { name }) =>
    said(
      `the boot dropped ${name ?? "a part"} of ${where(path)} the definition no longer reads`,
      "Nothing to do: the record is read without it.",
    ),
  EntityDiscarded: (path, { name }) =>
    said(
      `the boot removed ${name ?? "an entity record"} at ${where(path)}: none of its fields read`,
      "Nothing to do: the record is fetched again when a reader asks for it.",
    ),
  StorageSilent: () =>
    said(
      "the store has not answered the boot's load yet",
      "Check the store; the boot goes on once it answers.",
    ),
  SecondTabNoPersistence: () =>
    said(
      "another tab of the app holds its saved data, so this tab saves nothing",
      "Show the user a hint; reload this tab once the other one closes to save again.",
    ),
  UnboundLane: (path) =>
    said(
      `the work record ${where(path)} is held by no actor`,
      "Ensure its actor, or cancel the work from its owner.",
    ),
  HoldWithoutRecord: (path, { name }) =>
    said(
      `the work record ${where(path)} holds ${name ?? "work"} whose actor's record was reset, so no saved actor owns it`,
      "Ensure the actor: it starts fresh and hears what the work owes.",
    ),
  OldVersionActor: (path) =>
    said(
      `${where(path)} was saved under an earlier identity of its machine, whose name this build no longer reads`,
      "Nothing to do: the bytes are kept; roll back to read them, or forget the scope to remove them.",
    ),
  RestoreMissingInput: (path, { name }) =>
    said(
      `a saved copy in ${where(path)} lacks ${name ?? "an input field"}, so it starts again from its host`,
      "Nothing to do: the copy starts again from its host's filling and hears its saved work. To keep saved copies, add the field with Flow.initial or as optional, not as Flow.input.",
    ),
  NonDurableContextProvider: (path, { name }) =>
    said(
      `${where(path)} reads ${name ?? "a context provider"}, which is not saved, so nothing is saved while it is bound`,
      "Declare the provider with persist: true, or do not persist the actor that reads it.",
    ),
  ObligationCarried: (path) =>
    said(
      `the boot carries ${where(path)}'s work part unread`,
      "Nothing to do: a build that reads it picks it up.",
    ),
  InstanceReset: (path) =>
    said(
      `the boot reset an instance of ${where(path)}`,
      "Nothing to do: the instance starts fresh.",
    ),
  CorruptBookmark: (path, { name }) =>
    said(
      `the saved stream bookmark ${name ?? where(path)} could not be read`,
      "The stream resets its position and re-subscribes cleanly.",
    ),
  FillsOtherKey: (path, { name }) =>
    said(
      `${name ?? where(path)} swapped placed keys while filled memory held another key's items`,
      "Clear or isolate filled memory by key before switching placed keys.",
    ),
  DuplicateSession: (path, { name }) =>
    said(
      `${name ?? where(path)} has two concurrent actor sessions sharing one stream target and key`,
      "Subscribe each keyed stream target in at most one active actor or instance.",
    ),
  ...INSPECTION_MESSAGES,
};
