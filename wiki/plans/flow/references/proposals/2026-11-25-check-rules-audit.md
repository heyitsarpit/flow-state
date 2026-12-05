---
proposal check-rules-audit
status accepted user 2026-11-25
    proposed 2026-11-25
description Audits the 56 rules flow check carries (what to keep, drop, fix) and ranks 8 missing ones; nothing decided.
---
# Audit of the rules `flow check` enforces (proposed)

**Bottom line:** of the 56 rules `flow check` carries, none is wrong, but 21 are type-blocked backstops (keep, build
nothing new), 6 can never come out of `flow check`, 3 are weak, and 4 pieces of dead or duplicate data should go.
The real gap is the other direction: the Plans and Specs promise graph warnings that no Task owns, and four fixture
machines show the first one catching a genuine silent drop. Build `UnhandledEvent` and `StateUnreachable` in
@task.V3.T22 (both read only `Compiled`, neither false-positives on the 114 fixture machines and fragments), drop
`LikelyStuck` (it fires on 48 of them), and answer the eight questions in section 5.

**Status:** proposed. No Plan, Spec, Task or code changed. Numbers marked "probe" come from a read-only script over
every fixture app (114 machines and fragments, 59 app values); it ran from the scratchpad and is not committed.

**Read first:** @task.V3.T22 (acceptance and the 2026-11-24 requirements comment), @spec.Types.R11 and R12 (table
`Loading`, `CHECKS`), `wiki/plans/flow/CommandLine.plan` O5, `src/core/checks.ts`, `src/host/cli/check.ts`.

## 1. What `flow check` really reports

`CHECKS` (49 reasons: 44 errors, 5 warnings) plus 7 stand-alone codes make 56 rules. Who reports each is not what the
table's `stage` column says (that column is read nowhere: `rg '\bstage\b' src` finds only `checks.ts`).

| Reported as                                                    | Rules | Exit |
| -------------------------------------------------------------- | ----- | ---- |
| a finding beside every machine's (Refused/Blocked)             | 22    | 1    |
| a warning (never fails)                                        | 5     | 0    |
| a load failure: `definition()`, `resource()` or `app()` throws | 23    | 2    |
| never, because no machine or app can show them                 | 6     | none |

The 22 findings are the 20 body rows plus the two live "kept" reasons (`PropWithoutDefault`, `KeyOutsideInput`). The
23 load failures are 12 definition reasons, `PersistWithoutOutput`, the 7 stand-alone codes (`definition.ts:348-378`)
and 3 app rows (`host/app.ts:26-48`; the app's own `UnknownField` and `InvalidName` raise there too). A bad state name
in one definition therefore prints that one error, exits 2 and hides every other machine's findings, which is the
failure @spec.Types.R11 set out to remove. T22's H8 walk kept three reasons; only two are live (`PersistWithoutOutput`
is raised at `resource()`, `contract.ts:549`, so `definition.ts`'s `KEPT` entry is dead).

## 2. Every current rule

Verdicts: **keep** (a value-level rule types cannot make impossible); **backstop** (types already refuse it, the
construction check stays for untyped callers by @spec.Types.Q19, and T22 builds no new fixture for it); **drop** (from
`flow check`); **fix** (keep, change words or name). "Def" raises at `definition()`; "body" is a Refused machine.

| Rule                  | Where    | Verdict  | Catches, with an example                                    |
| --------------------- | -------- | -------- | ----------------------------------------------------------- |
| WrongKind             | def      | backstop | `definition(null)`; `definition.test-d.ts:64-80`            |
| MissingField          | def      | backstop | `.each` with no `by`; `fragments.test-d.ts:109`             |
| UnknownField          | all      | keep     | `gaurd:` in a body; runtime-only by Q19                     |
| UnknownEvent          | def      | backstop | ending mapped to a public event; `machine.test-d.ts:47`     |
| DuplicateName         | def      | keep     | two pause reasons alike; state and slot cases are typed     |
| InvalidName           | def      | keep     | a name with a control character; not typed                  |
| EmptyCompound         | def      | backstop | `{ A: [] }`; no type pin found                              |
| NoSource              | def      | backstop | a memory field with no source; `definition.test-d.ts:25`    |
| ReservedField         | def      | keep     | a memory field named `_tag`                                 |
| ComputedStart         | def      | backstop | `Flow.initial(S, () => 1)`; `definition.test-d.ts:97`       |
| NameCollision         | def      | keep     | a prop named like a memory field; no test names it          |
| PropWithoutDefault    | Blocked  | keep     | `props: { n: Schema.Number }`; read off the Schema          |
| PersistWithoutOutput  | resource | backstop | `persist: true`, no `output`; `contract.ts:547`             |
| KeyOutsideInput       | Blocked  | keep     | key names a non-input field; twin below is dropped          |
| TwoProviders          | def      | backstop | one slot from two machines; `context.test-d.ts:86`          |
| ForeignToken          | body     | backstop | another definition's `S.X`; `tokens.test-d.ts:50-161`       |
| UnknownState          | body     | backstop | `states: { Zed }`; `excess-keys.test-d.ts:251`              |
| DelayOutOfRange       | body     | keep     | `schedule: "-5 minutes"`; computed delays go unchecked      |
| ArmedAndDisarmed      | body     | keep     | one event in `armOn` and `disarmOn`                         |
| ArmOnKeyed            | body     | keep     | `armOn` on a keyed schedule                                 |
| ArmOnBesideRestart    | body     | keep     | an event in `armOn` beside `restartOn`                      |
| ScheduleUndeclared    | body     | backstop | schedule not on the definition; `excess-keys.test-d.ts:185` |
| KeysMissing           | body     | backstop | keyed schedule, no `keys`; `schedules.test-d.ts:81`         |
| KeysUnexpected        | body     | backstop | `keys` on an unkeyed schedule; `schedules.test-d.ts:88`     |
| RestartOnUndeclared   | body     | backstop | `restartOn` the declaration lacks                           |
| RestartOnMissing      | body     | backstop | declared `restartOn`, placement gives none                  |
| ReasonUndeclared      | body     | backstop | a `paused` key no `pausedBy` names                          |
| ReasonMissing         | body     | backstop | `excess-keys.test-d.ts:301`                                 |
| Unfilled              | body     | backstop | an exit or callback unfilled; `fragments.test-d.ts:360`     |
| LeavesPlacement       | body     | keep     | a raise into a slot the same alternative leaves             |
| UnhandledEvent        | body     | fix      | reaction event no state handles; rename (see 3.1)           |
| DuplicateReaction     | body     | fix      | two `C.x.change` sending one event; help gives no reason    |
| LeafHasChildren       | body     | backstop | a leaf with `states`; `tree.test-d.ts:50`                   |
| DefaultNotChild       | body     | backstop | default not a direct child; `tree.test-d.ts:42`             |
| MissingDefault        | body     | backstop | compound with no default; `tree.test-d.ts:57`               |
| MachineTwice          | app()    | keep     | one machine under two keys                                  |
| DuplicateMachineId    | app()    | keep     | two machines, one id                                        |
| DuplicateContractId   | app()    | keep     | two contracts, one id                                       |
| MissingEvents         | boot     | drop     | a hand-made Compiled; `compiled.test.ts:120`                |
| BareFunction          | boot     | drop     | same; walks every Compiled deeply on each check             |
| MissingService        | setup    | drop     | needs the services Layer; check never sees it               |
| PropsOnSharedActor    | runtime  | drop     | needs an `ensure` call; check never sees it                 |
| NameNeedsInput        | runtime  | drop     | needs a call; check never sees it                           |
| WrongProvider         | runtime  | drop     | needs refs; see ContextProviderNotInApp                     |
| FanOutNeverHandled    | warning  | fix      | raise whose event the fragment handles nowhere              |
| ExitUnreachable       | warning  | keep     | a subroutine exit no reachable state takes                  |
| CancelOnOwnedLane     | warning  | keep     | listed cancel of the actor's own saved write                |
| SavedNeverKept        | warning  | keep     | saved read with `gcTime: 0`                                 |
| SharedTransaction     | warning  | keep     | two machines commit one transaction; fires on 3 fixtures    |
| TwoDefaults           | def      | keep     | `Flow.initial` beside a Schema default                      |
| ImpureDefault         | def      | keep     | a default that is not a constant                            |
| IdentityFieldOptional | def      | keep     | an optional input field                                     |
| ReservedStateName     | def      | keep     | a state named `child` or a top-level `root`                 |
| UnknownNotUncertain   | def      | keep     | `unknown:` mapped to a non-uncertain event                  |
| SharedContract        | def      | keep     | two operations write one contract                           |
| KeyFieldOptional      | def      | keep     | an optional key field                                       |

Counts: 56 rules; 21 backstops; 6 to drop from `flow check` (the 6 "never" rows above); 3 to fix by words or name;
26 keep. Evidence for the drops: `MissingEvents` and `BareFunction` are reachable only by putting a function into a
machine's own Compiled (`tests/compile/compiled.test.ts:120-138`), yet `check.ts:47-48` runs `malformedOf` on every
Built machine; the four runtime rows need a services Layer or an actor call, and `flow.config.ts` lists apps only
(@plan.CommandLine.O6). Dropping them from the check path leaves the Runtime's boot guard as it is.

### 2.1 Redundant or dead, apart from the table

1. `malformedOf` repeats `KeyOutsideInput` (`well-formed.ts:140-147`), already a definition finding
   (`operation-checks.ts:36-40`) that makes the machine Blocked, so a Built machine never reaches it.
2. `CHECKS.stage` is written 49 times and read nowhere. It is also wrong for reasons that fire at several stages
   (`UnknownField` at definition, body and app; `WrongKind` at definition and body). Drop it, or make a stage real
   (@spec.Types.R12 sketches `construction`, `graph`, `story`; the code uses five other words).
3. `KEPT` in `definition.ts:310-314` lists `PersistWithoutOutput`, which nothing produces at definition stage.
4. The 7 stand-alone codes have no `CHECKS` row, so `severityOf` (`check.ts:22-25`) answers "error" for them by default.
   That breaks "one reason, one row" (@spec.Types.R12); a warning among them could never be silenced or classed.

### 2.2 Weak rules

- `FanOutNeverHandled` fires for any raise into a slot, single instance or fan-out (`core/fan-out.ts:28-36` never
  reads `each`), but its name and message say "fan-out" and "every copy skips it".
- `SharedTransaction` counts any two machines that commit a transaction, even when their keys never meet; it fires on
  chat, kanban and shop. The silence option is the user's accepted answer (T22, 2026-11-23); only the word list is weak.
- `ForeignToken`, `UnknownState` and `UnknownEvent` name the bad path but not what would have been right (the owner
  definition, or the valid states and events), though the details could carry it.
- `DuplicateReaction` is a refusal whose help says how to comply but not what goes wrong.
- `UnhandledEvent` (the reaction row) shares its name with the graph warning the Spec plans (@spec.Types R12 and the
  `CHECKS` sketch rename it `ReactionUnhandled`); `machine.ts:186` still uses the old name.
- `SharedContract` (one machine, error) and `SharedTransaction` (two machines, warning) are one idea in two words.

## 3. Missing rules, ranked by value to an app author

"Probe" counts are over the 114 fixture machines and fragments. Every rule below reads only `Compiled` and runs no
callback (@plan.CommandLine.O5 says no callback runs). The Specs already promise 3.1, 3.2 and 3.6
(`Types.spec:822-826`, `Types.md:73`, `CommandLine.plan` O5 warnings) but no Task acceptance lists them.

### 3.1 `UnhandledEvent`: something sends it, no state handles it (warning)

**Why it matters:** a transaction's ending, a schedule's send or a declared event that no handler names is dropped
without trace. **Example (fixture `search/result-list.ts`):** a failed lookup maps to `E.Failed`, no state handles
`Failed`, so the list stays `LOADING` forever with no message. **Decide it:** collect the events produced by operation
mappings (`Operation.success`, `failure`, `notSent`, `unknown`), schedule sends, reactions and raises; each must be in
`handledTags`, or in any schedule's `armOn` or `disarmOn`, or be a declared public event used nowhere. Qualify a
fragment's operations by running the rule on each placed fragment's own Compiled (as `placedIn` already does).
**False positives:** counting `armOn`/`disarmOn` as handling is required; without it the probe flags `Quiet`,
`CancelBoost`, `WindowOpened` (home/room.ts) and `VideoStarted` (sign-in/session.ts). With it the probe finds 4
machines, all real silent drops: Home/Thermometer `Unread`, Search/ResultList `Failed`, Search/Saved `SavedOk`,
Workspace/Shell `Renamed`. An intentional drop is silenced per machine by the existing `silence` option. A per-leaf
refinement (a late ending handled only in some states, @plan.CommandLine.O5's "arrival set") has real false-positive
risk and belongs to the Operations Tasks, not here. Rename the reaction row `ReactionUnhandled` in the same change.

### 3.2 `StateUnreachable`: no path reaches the state (warning)

**Why it matters:** a state left behind by a refactor, with the handlers and schedules inside it. **Example:**
`Toaster` where nothing targets `TOASTING.DARK` (the walkthrough of `Types.md:72`). **Decide it:** the fixed-point
walk `reachableAlternatives` in `core/warnings.ts:25-52` already does for subroutine exits (guards passable, targets
entering ancestors and the default leaf, a history entering every state below it); the unreachable states are the
nodes it never entered. @task.V3.T106's `RuleSubjectUnreachable` needs the same reachable set, so build it once
(T106's build-time choices 2 and 3) and share it. **False positives:** none by construction (guards over-approximated),
except states a host places by slot (a subroutine's own states): walk the fragment's Compiled, not the host's. Probe:
0 hits, as expected for fixtures that run.

### 3.3 `EventNeverProduced`: a handled internal event nothing can send (warning)

**Why it matters:** a dead handler that reads as live code. **Example (fixture `cells/machines/cells.ts:56,187`):**
`CartLoaded` is declared and handled; no operation, schedule or reaction produces it. **Decide it:** an internal event
absent from every operation mapping, schedule send, reaction and raise, yet in `handledTags`. **False positives:** an
event raised only by a host through a fragment's `hostEvents` (check fragments against their placements). Probe: 1 hit,
true. The same walk gives 3.1's data, so build them together.

### 3.4 `ContextProviderNotInApp`: a slot's provider is not in the app (error)

**Why it matters:** every actor of the consumer is refused at admission (`MissingContextProvider`,
`host/wiring.ts:61-63`), so the mistake shows at the first `ensure`, not at check. **Decide it:** each
`compiled.context` slot names its provider machine id; the id must be one of the app's. **False positives:** none (a
provider outside the app can never be wired). Probe: 0 of 133 slots. The weaker variant (a slot with no default
wiring) has false positives, since a ref may override it (`wiring.ts:69-74`); leave it out.

### 3.5 `UnencodableMemory`: a persisted machine holds memory that cannot be saved (error) [spike first]

**Why it matters:** the save drops or refuses the value at run time (`UnencodableValue`, `core/persist.ts:239,273`),
and `definition()` is silent. **Example:** `persist: true` with `Flow.initial(Schema.instanceOf(Map), new Map())`
builds clean (probe against `src`, no finding). **Decide it:** not yet sound. A walk for a `Declaration` left in
`SchemaAST.toEncoded(Schema.toCodecJson(field))` catches `Map`, `Set` and class instances, but it also flags
`Schema.Json`, which is saved fine: both carry the same annotation keys (`toCodecJson` among them), so the AST alone
cannot tell them apart. Probe: it flags Workspace/Outline `doc` and Workspace/Nests `lists`, `index`, all
`Schema.Json`, so 2 of 49 persisted machines would be false errors. Needs a short spike (a witness encode, or a
whitelist of Effect's own JSON declarations) before it is a rule. `InputFieldForm` in the Plan is the same family.

### 3.6 Unused declarations: `ScheduleUnplaced`, `UnusedEmit`, `UnusedOperation` (warning, one family)

**Why it matters:** dead declarations. **Decide it:** declared schedules in no `Node.schedules` or `rootSchedules`; an
`emits` entry no alternative's `emits` names; an operation no action, placement or guard names. **False positives:**
none (all three are data in `Compiled`). Probe: 0 hits each, so low value today; cheap once 3.1's walk exists. The
Plan names `UnusedEmit` and `UnusedOperation` ("proposed name"). A single reason `Unused` with `about` would be one
public word instead of three: the user's call.

### 3.7 `SendTarget`: sends to a machine or event that cannot take them (info) [needs data]

**Why it matters:** the Plan's "unensured send targets" and "send cycles" warnings. **Not decidable today:** an
`Action.Send` holds `to` and `event` as Slots computed at run time (`core/compiled.ts`, `Action`), so `Compiled` knows
neither the target machine nor the event. It would need the token form (`Target.E.X.from(f)`) to record the target
definition id and event name at compile time; the callback form stays unknown. The user ruled on 2026-11-19 that cycles
are information, never refused (`wiki/tasks/V3/P4.task` near line 3628). New compiled data: a Compile Spec
change, the user's call; low rank.

### 3.8 `CancelOnMoneyWrite` (Pending D19): not decidable as accepted

D19 says warn when "a transaction that declares `idempotency` uses `concurrency: "cancel"`". `contract.ts:474` defaults
`idempotency` to `"attempt"`, so `Compiled` cannot tell a declared one from the default, and "money-shaped" has no
field. Firing on every cancel write would flag the `player` and `draft` fixtures (`fixtures/*/operations/writes.ts`).
Operations O1's "money-shaped write keyed by the Attempt" has the same hole. A marker is a new public word: the user's
call; until then the rule cannot be built honestly.

### 3.9 Considered and rejected

| Candidate                         | Why not                                                                          |
| --------------------------------- | -------------------------------------------------------------------------------- |
| `LikelyStuck` (Spec sketch)       | fires on about 48 of 114: resting states (`SHOWN`, `OPEN`, `READY`) have no exit |
| props never read                  | reads are closures over `props` (`FillInput`, `UpdateInput`); no read set        |
| context slot never read           | same: handlers read `context` by closure; only `C.slot.change` is data           |
| emit never heard                  | listeners are the host's, outside `Compiled`                                     |
| schedule never armed              | an empty `armOn` still arms on entry (probe: `onEntry: true`)                    |
| `latest` lane's superseded ending | `Superseded` is evidence, not an event (`Operations.plan` near line 208)         |

## 4. Order of work if the user agrees

1. T22: `UnhandledEvent` with the `ReactionUnhandled` rename, `StateUnreachable`, `EventNeverProduced`, each with a
   fixture that fires, a near fixture that does not, and a planted fault.
2. T22: the cleanups of 2.1 and the drops of section 2, so the check path matches its table.
3. Later Task: `ContextProviderNotInApp`, then the `Unused` family; `UnencodableMemory` after a spike.

## 5. Questions for the user

**Q1. Build `UnhandledEvent` (3.1) in T22, and rename the reaction row `ReactionUnhandled`?**
A: yes, both. B: leave it to a later Task. *Recommend A:* it found 4 real drops in the fixtures, needs no new data and
the Spec already names it.

**Q2. Build `StateUnreachable` (3.2) in T22 and strike `LikelyStuck` from @spec.Types' `CHECKS` sketch?**
A: yes to both. B: build neither. *Recommend A:* the first costs a walk that exists, the second would warn on 42% of
the fixtures. If T106 builds the shared reachable set first, T22 reads it.

**Q3. Add `EventNeverProduced` (3.3) with 3.1?** A: yes. B: skip. *Recommend A:* one true hit, same walk.

**Q4. Drop the six rows `flow check` can never emit, plus the dead data of 2.1 (`stage`, `KEPT`'s
`PersistWithoutOutput`, the `KeyOutsideInput` twin)?**
A: drop all. B: drop the six, keep `stage` for the Spec's later graph stage. *Recommend A:* nothing reads `stage`; add
it back with the first rule that needs it.

**Q5. Give the 7 stand-alone codes `CHECKS` rows (names unchanged), and make `app()` return a value like `machine()`
so `MachineTwice` and its kin print beside the machines' findings?** A: both. B: only the rows. C: neither.
*Recommend A:* @spec.Types.R11 already lists `app` among constructors that do not raise, and today a duplicate machine
id hides every other finding behind exit 2.

**Q6. Public names (the user's call): rename `FanOutNeverHandled` (it is not fan-out only), align `SharedContract` and
`SharedTransaction`, and fold `ScheduleUnplaced`/`UnusedEmit`/`UnusedOperation` into one `Unused`?**
A: `RaiseNeverHandled`, keep the other two, no `Unused` family (three small names). B: reword the message only, keep
every name. *Recommend B:* no public churn; fix the "every copy" wording now and revisit names at T31.

**Q7. Pending D19 and Operations O1's money-shaped warning: withdraw or add a marker?** A: withdraw both until a real
case needs it. B: add a marker word to `transaction()`. *Recommend A:* the data to decide it does not exist, and a
marker is new public vocabulary.

**Q8. Spike `UnencodableMemory` (3.5) as its own Task?** A: yes, after T22. B: no. *Recommend A:* a silent loss of
saved data is the costliest miss on this list; the false positive on `Schema.Json` shows the spike is the real work.
