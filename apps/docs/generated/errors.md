# Error codes

Every code Flow raises or reports: 74 in all.

## ArtifactIdentityMismatch

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## BlockedByDependents

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## CleanupFailed

Class: ByCause. Raised as a Diagnostic.

Reasons:

- `Closing`
- `RunEnded`
- `AfterDispose`

## CodecMalformed

Class: Failure. Raised as a Diagnostic.

Reasons:

- `utf8`
- `json`
- `nonCanonical`
- `cycle`
- `negativeZero`
- `nonFinite`
- `loneSurrogate`
- `notPlain`
- `sparse`

## CodecSchemaMismatch

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## ConcurrentCapture

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## ConfigLoadFailed

Class: Failure. Raised as a Diagnostic.

Reasons:

- `Missing`
- `NotLoaded`
- `NotAConfig`
- `Unreadable`
- `GlobUnreadable`
- `GlobEmpty`
- `OutsideRoot`
- `ForeignStory`
- `DuplicateStory`
- `NoStory`

## ConflictingActorRef

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## ContextCycle

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## CorruptBookmark

Class: Failure. A boot report names it.

No closed reasons.

## Defect

Class: Defect. Raised as a Diagnostic.

Reasons:

- `OperationsThrew`
- `BodyThrew`
- `CallFailed`
- `ReadThrew`
- `ListenerThrew`
- `ServicesFailed`
- `CommandDied`

## DehydrateCommitInFlight

Class: Failure. A boot report names it.

No closed reasons.

## DehydratePersistentSetup

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## DehydrateUnsettled

Class: Failure. A boot report names it.

No closed reasons.

## DuplicateSession

Class: Failure. A boot report names it.

No closed reasons.

## EntityDiscarded

Class: Failure. A boot report names it.

No closed reasons.

## EntryLoadFailed

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## EntryMismatch

Class: Defect. Raised as a Diagnostic.

No closed reasons.

## EvidenceUnavailable

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## FieldDropped

Class: Failure. A boot report names it.

No closed reasons.

## FillsOtherKey

Class: Failure. A boot report names it.

No closed reasons.

## ForeignActorRef

Class: Failure. Raised as a Diagnostic.

Reasons:

- `NotInApp`
- `OtherRuntime`
- `ProviderNotInApp`

## GuardDefect

Class: Defect. Raised as a Diagnostic.

No closed reasons.

## HoldWithoutRecord

Class: Failure. A boot report names it.

No closed reasons.

## HydrateOutsideProvider

Class: Defect. Raised as a Diagnostic.

No closed reasons.

## HydrationCrossRequest

Class: Defect. Raised as a Diagnostic.

No closed reasons.

## HydrationIncompatible

Class: Failure. A boot report names it.

No closed reasons.

## HydrationMalformed

Class: Failure. A boot report names it.

No closed reasons.

## HydrationRejected

Class: Failure. A boot report names it.

No closed reasons.

## HydrationScopeMismatch

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## IdentityFieldOptional

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## ImpureDefault

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## InspectorAlreadyAttached

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## InspectorSinkFailed

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## InstanceReset

Class: Failure. A boot report names it.

No closed reasons.

## InvalidArtifactOperand

Class: Failure. Raised as a Diagnostic.

Reasons:

- `UnknownSelector`

## InvalidConfiguration

Class: Failure. Raised as a Diagnostic.

Reasons:

- `WrongKind` (error): <id> is not of the kind it must be. Fix the configuration.
- `MissingField` (error): <id> is missing. Fix the configuration.
- `UnknownField` (error): <id> is not a field here. Fix the configuration.
- `ForeignToken` (error): <id> is not this definition's. Use the tokens the machine body receives: S, E and O of this definition.
- `UnknownEvent` (error): <id> names no event . Name an event the definition declares.
- `UnknownState` (error): <id> names no child state . Write bodies only for the definition's states.
- `DuplicateName` (error): <id> repeats a name. Give each declared part its own name.
- `InvalidName` (error): the name <id> is not a valid name. Use a nonempty name with no control characters or lone surrogates.
- `EmptyCompound` (error): a state list is empty. Give every compound at least one child state.
- `NoSource` (error): <id> has no source. Start the field with Flow.input, Flow.initial, or make it an optional key.
- `ReservedField` (error): <id> declares _tag. Rename the field: _tag is Flow's.
- `ComputedStart` (error): <id> starts from a function. Start the field at a constant; derive a value other fields determine where it is read, or take it as an input.
- `NameCollision` (error): the prop <id> is named like another part of the definition. Give the prop a name no memory field, state, slot, operation or emit has.
- `ControlNamedLikeEndpoint` (error): <id>'s control <id> is named like its endpoint <id>. Rename the control: a server's controls and endpoints share one namespace.
- `PropWithoutDefault` (error): the prop <id> has no default. Give the prop's Schema a decoding default, with Schema.withDecodingDefaultKey.
- `PersistWithoutOutput` (error): the persisted resource <id> declares no output. Give a resource saved on the device its output Schema, which reads its saved data back.
- `KeyOutsideInput` (error): <id>'s key fields  are not input fields. Key an operation only by fields of its input.
- `TwoProviders` (error): <id> comes from one provider, not another. A slot binds one provider: give the other provider's values a slot of their own.
- `DelayOutOfRange` (error): a schedule's delay is not between 0 and 2^31 - 1 ms. Give the schedule a finite delay of at most 2^31 - 1 ms (about 24.8 days).
- `ArmedAndDisarmed` (error): an event both arms and disarms the schedule . List an event in armOn or in disarmOn, not both.
- `ArmOnKeyed` (error): the keyed schedule  lists armOn. A keyed schedule arms each key as it appears: drop armOn.
- `ArmOnBesideRestart` (error): the schedule  lists an event in armOn beside restartOn. Beside restartOn, armOn may hold only Flow.entry.
- `ScheduleUndeclared` (error): the schedule  is not declared on the definition. Declare it on the definition: schedules: { name: {} }.
- `KeysMissing` (error): the keyed schedule  is placed without keys. Give a keyed schedule keys: ({ memory }) => [key records].
- `KeysUnexpected` (error): the schedule  is declared without a key. Declare its key on the definition: schedules: { name: { key: { ... } } }, or drop keys.
- `RestartOnUndeclared` (error): the schedule  declares no restartOn. Declare its selection's Schema on the definition: schedules: { name: { restartOn: Schema } }, or drop restartOn.
- `RestartOnMissing` (error): the schedule  declares restartOn and is placed without one. Give the placement its restartOn: (input) => selection.
- `ReasonUndeclared` (error): the schedule  declares no pause reason . Name the reason in its declaration's pausedBy, or drop it.
- `ReasonMissing` (error): the schedule  has no callback for its reason . Give every declared reason its callback in paused.
- `Unfilled` (error): the callback  has no filling. Fill the callback where the fragment is placed.
- `LeavesPlacement` (error): <id> moves out of the state, where a slot is placed, in the turn it reaches it. Move in a later turn, or place the slot where the move does not leave it, so the work it issues is not ended in the turn that issues it.
- `ReactionUnhandled` (error): no state handles , the reaction's event. Handle the event in an on block of the root or of a state.
- `DuplicateReaction` (error): two reactions of slot  send one event. Write one reaction per slot and event: join their whens into one.
- `LeafHasChildren` (error): the leaf <id> declares a default or states. Give a leaf only on and schedules.
- `DefaultNotChild` (error): the default is not a direct child of its state. Name a direct child as default.
- `MissingDefault` (error): <id> has no default. Name a direct child as default.
- `RuleNameTwice` (error): the rule name  is used twice. Give every invariant and turns rule its own name within the machine or fragment.
- `RulesEmpty` (error): the rules declares no invariants, turns, or terminals. Write at least one rule or terminal, or omit .rules(...).
- `RulesWrongSubject` (error): rules built for another definition cannot attach to this machine. Attach a build from rules(D, build) only to machines of the same definition.
- `TerminalLeft` (error): terminal <id> can be left via a handler. Remove the edge leaving the terminal state, guard it out with the terminal token, or drop the state from terminals.
- `DuplicatePlacement` (error): <id> places an operation where another placement of it is active too. Place the operation once on the path to each state, in the outermost state that needs it, or as one keyed .each placement.
- `VerbMismatch` (error): <id> asks a resource with a verb, but its endings map the other verb's data. Map a placed resource's data with value and a looked-up resource's with success, or ask it with the verb its mapping names.
- `KeyRequired` (error): <id> names no key of a keyed write, so no lane can be named. Pass the key, or use the key-less member only in the handler of an ending that operation alone maps.
- `MachineTwice` (error): the machine under  is also under . List each machine once.
- `DuplicateMachineId` (error):  and  share one machine id. Give every machine its own id.
- `DuplicateContractId` (error):  and  are two contracts with one id. Give every contract its own id.
- `RulesDiffer` (error): a machine or fragment appears in this run with two different rule sets. Attach one shared .rules(build) across every copy and machine of that id in the run.
- `FanOutNeverHandled` (warning): <id> raises an event into a slot, whose fragment handles it in no state. Handle the event in the fragment, or stop raising it: the fragment skips it as Unhandled.
- `UnhandledEvent` (warning): <id> sends an event (a send), and no state handles it. Handle the event at the root or in a state, or stop sending it; silence UnhandledEvent for the machine to keep it.
- `StateUnreachable` (warning): no path from <id>'s default enters the state. Target the state from a handler, make it a default, or remove it.
- `EventNeverProduced` (warning): <id> handles the internal event , which no ending, schedule, reaction or raise sends. Send the event from an ending, a schedule or a reaction, or drop its handler.
- `ExitUnreachable` (warning): no state the subroutine reaches from its default takes the exit <id>. Take the exit from a state the subroutine reaches, or drop the exit.
- `CancelOnOwnedLane` (warning): <id> cancels an operation, saved work of this actor's own lane, when the instance is abandoned, so the actor's disposal drops it. Cancel it in the actions of the event that abandons the work, or list it with onDispose: false.
- `AsksForever` (warning): <id> handles an ending of an operation by asking it again on every path, one of them unguarded, so a failure that repeats asks forever. Give up on some path, such as after a count of tries in memory, or wait for the user or a schedule before asking again.
- `SavedNeverKept` (warning): <id> is saved on the device but kept no gcTime once unheld, so its saved entry never installs. Give the resource a gcTime above 0, or do not persist it.
- `RuleSubjectUnreachable` (warning): rule  watches a subject that no reachable path reaches. Reach that state or handle that event from initial state, or remove the unreachable rule.
- `KeyOmitsInput` (warning): <id>'s key leaves out its input field , so two inputs that differ there share one entry. Name every input field in the resource's key.
- `SharedTransaction` (warning): one machine and another commit the transaction <id>, each on its own lane, so serialize does not order their commits. Commit it from one machine, or silence SharedTransaction for this transaction in flow.config.ts.
- `RulesBypassed` (warning): a bare value runs without rules while another app runs its ruled build. Attach the ruled build where the value is constructed so every app runs with the same rules.
- `LazyHeldEagerly` (warning): lazy machine is held by eager wiring, so its code loads at ready. Wire the slot where the feature opens, or make the entry eager.
- `LoaderNotImport` (warning): the loader of lazy machine is not a literal import(). Write load as () => import("./module.ts"), optionally selecting an export with .then.
- `DuplicateEntityId` (error): two entities share the id the entry (DuplicateEntityId). Give each entity its own id.
- `DuplicateDomainId` (error): two domains share the id the entry (DuplicateDomainId). Give each domain its own id.
- `DuplicateDomainOperation` (error): the entry is bound by more than one domain entry (DuplicateDomainOperation). Bind each operation in one domain entry.
- `DuplicateByKeyLoader` (error): the entry has more than one .byKey loader (DuplicateByKeyLoader). Keep one .byKey read per entity.
- `UndeclaredEntity` (error): the entry names an entity no domain entry declares (UndeclaredEntity). Name the entity in the domain entry that reads or writes it.
- `GoneWithoutKey` (error): the entry declares .gone without .byKey (GoneWithoutKey). Give the read a .byKey loader, or drop .gone.
- `InvalidVersionField` (error): the entry's version is not a number, Date or bigint field outside the key (InvalidVersionField). Name a number, Date or bigint field as the version.
- `DeleteVersionMissing` (error): the entry deletes a versioned record without its version (DeleteVersionMissing). Confirm the delete with the version the server answered.
- `VersionInFilter` (error): the entry filters on the version field (VersionInFilter). Filter on other fields; the version only orders confirmations.
- `VersionInOrder` (error): the entry orders by the version field (VersionInOrder). Order by other fields, ending on the primary key.
- `VersionInPatch` (error): the entry predicts the version field (VersionInPatch). Leave the version to the server.
- `IncompleteOrderTail` (error): the entry's order does not end on the primary key (IncompleteOrderTail). End the order with the primary key's fields.
- `UncoveredReadInput` (error): the entry never reads the input an input (UncoveredReadInput). Read every input in .where, .pagedBy, .ignoring or serverMatches.
- `UndeclaredPredictTarget` (error): the entry predicts a record of an entity no domain entry declares (UndeclaredPredictTarget). Declare the entity in a domain entry.
- `InvalidWriteKeySelection` (error): the entry selects a record key the entity cannot read (InvalidWriteKeySelection). Select the entity's primary key fields.
- `CallSiteOptimisticOnDomain` (error): the entry is a domain write given optimistic at its call (CallSiteOptimisticOnDomain). Predict in the domain's .predicts, not at the call.
- `DomainWriteCancelConcurrency` (error): the entry is a domain write with cancel concurrency (DomainWriteCancelConcurrency). Use reject, latest or serialize for a predicting write.
- `ListenRequiresEvery` (error): the entry listens to a stream that does not deliver every item (ListenRequiresEvery). Listen to a stream declared with delivers: "every".
- `GuardedUnbound` (error): the entry is guarded but no domain write binds it (GuardedUnbound). Bind the write in a domain, or drop guarded.
- `GuardedWithoutVersion` (error): the entry is guarded but its entity has no version (GuardedWithoutVersion). Give the entity a version field, or drop guarded.
- `GuardedWithoutTarget` (error): the entry is guarded but predicts no record (GuardedWithoutTarget). Predict the record it writes, or drop guarded.
- `TwoDefaults` (error): <id> has a Schema default beside Flow.initial. Keep one default: drop the Schema's default or Flow.initial.
- `ImpureDefault` (error): <id>'s default is not a succeeded value. Give the field a constant default; a time or an id comes from an event or the Runtime.
- `IdentityFieldOptional` (error): the input field <id> is optional, defaulted or not string-encoded. Make every input field required, default-free and string-encoded: input names the actor.
- `ReservedStateName` (error): the state name <id> is reserved. Rename the state: is, child, history, self, __proto__ and a top-level root are Flow's.
- `UnknownNotUncertain` (error): an operation's unknown ending maps to an event, not a Flow.uncertain event. Map unknown: to an internal event declared with Flow.uncertain.
- `SharedContract` (error): an operation and another both write one contract. Declare one write operation per write contract.
- `KeyFieldOptional` (error): an operation's key field  is optional. Make every key field of the contract's input required.
- `SharedFills` (error): <id> fills a memory field, which another stream operation of this machine fills too, so neither knows whose items the field holds. Give each stream operation its own fills field, or set fills: false on all but one.
- `UnresolvedHold` (error): <id> can end unknown and hold its lane, but no action retries or cancels it, so a held lane is never released. Retry or cancel the write in a handler of its unknown ending, or list a cancel in whenAbandoned.
- `UnusedOperation` (warning): <id> is declared but no action asks it and no state places it, so it never runs. Commit, look up or place the operation, or remove it.
- `UnusedEmit` (warning): <id> is a declared emit no transition emits, so its listeners never hear it. Emit it from a transition, or remove it from emits.
- `MissingEvents` (error): <id> has no events table. Build the machine with machine(); a Runtime runs only what it compiled.
- `BareFunction` (error): the machine holds a function at <id> that is not a Slot. Build the machine with machine(); every closure is a named Slot.
- `MissingService` (error): an operation needs the service , which the Runtime's services lack. Provide the service in the setup's services Layer, or in the Story's fixtures.
- `PropsOnSharedActor` (error): <id> declares props, so it has no shared actors. Create its actors with createActor, which takes their props.
- `NameNeedsInput` (error): <id> has no input, so it is named by a literal string. Name the actor with a literal string, or give the machine Flow.input fields.
- `WrongProvider` (error): the slot is provided by another machine, not this one. Wire the slot to an actor of the machine it declares.

## InvalidEvent

Class: Failure. Raised as a Diagnostic.

Reasons:

- `PayloadRefused`
- `NotPublic`

## InvalidInspectorCapacity

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## InvalidKey

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## InvalidLifecycleTransition

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## InvalidStoryEvidence

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## InvalidTraceRecord

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## InvalidUsage

Class: Failure. Raised as a Diagnostic.

Reasons:

- `UnknownStory`
- `UnknownMachine`
- `AmbiguousMachine`
- `Arguments`
- `UnknownCheckpoint`
- `TraceOutput`

## InvariantViolation

Class: Defect. Raised as a Diagnostic.

No closed reasons.

## KeyFieldOptional

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## MissingContextProvider

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## NoDigestKey

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## NonDurableContextProvider

Class: Failure. A boot report names it.

No closed reasons.

## ObligationCarried

Class: Failure. A boot report names it.

No closed reasons.

## OldVersionActor

Class: Failure. A boot report names it.

No closed reasons.

## OutputFailed

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## RecordKept

Class: Failure. A boot report names it.

No closed reasons.

## RecordNotPersisted

Class: Failure. A boot report names it.

No closed reasons.

## RecordShapeChanged

Class: Failure. A boot report names it.

No closed reasons.

## RecordUndecodable

Class: Failure. A boot report names it.

No closed reasons.

## ReleaseOverdue

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## ReservedStateName

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## RestoreMissingInput

Class: Failure. A boot report names it.

No closed reasons.

## RunFailed

Class: ByCause. Raised as a Diagnostic.

No closed reasons.

## RuntimeDisposed

Class: Failure. Raised as a Diagnostic.

Reasons:

- `Disposed`
- `Stopped`

## RuntimeNotReady

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## SchemaValidation

Class: Failure. Raised as a Diagnostic.

Reasons:

- `InputRefused`
- `InputUnencodable`
- `PropsRefused`

## SecondTabNoPersistence

Class: Failure. A boot report names it.

No closed reasons.

## SelectedNoKey

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## SharedContract

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## StorageFailure

Class: Failure. A boot report names it.

Reasons:

- `quota`
- `closed`
- `aborted`
- `failed`
- `fenced`
- `unbooted`
- `unloaded`
- `unsaved`
- `overdue`
- `late`
- `stopped`

## StorageSilent

Class: Failure. A boot report names it.

No closed reasons.

## TwoDefaults

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## TypeFactsUnavailable

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## UnboundLane

Class: Failure. A boot report names it.

No closed reasons.

## UnencodableValue

Class: Failure. A boot report names it.

No closed reasons.

## UnknownNotUncertain

Class: Failure. Raised as a Diagnostic.

No closed reasons.

## UserClosure

Class: Failure. Raised as a Diagnostic.

No closed reasons.
