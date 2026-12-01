---
proposal multitab-coherent-handover
status accepted agent design-lead 2026-12-01 [@task.V3.T27, @spec.Host]
supersedes @proposal.tab-takeover
description Multi-tab single-writer handover, Read-only Cmd+Click, live EntityStore sync, and bfcache/freeze/T115 fixes.
---
# Multi-tab coordinated persistence and handover

**Bottom line:** Each tab keeps its own synchronous in-process Runtime and React view while at most one tab owns
persistence (`"Owner"`) per `(app, scope)`. Background `Cmd+Click` tabs boot silently via read-only IndexedDB reads
without stealing locks; switching focus to a `Second` tab cooperatively hands off `Owner` once the background `Owner`
flushes cleanly with zero active `OnWire` writes; `persist: true` writes never silently downgrade to unpersisted
HTTP calls; unexpectedly fenced ex-owners stand down terminally (`"OwnershipLost"`) so two endings never ping-pong;
and confirmed entity truth plus advisory holds synchronize live across tabs over `BroadcastChannel` (`TabChannel`).

**Prior art:** Extends and resolves all open questions in @proposal.tab-takeover and @proposal.tab-takeover-review,
@plan.Persistence (`O6`, `O7`), @plan.Runtime (`O7`), @plan.FlowState (`C2`), and Safari 26.6 empirical findings in
code:packages/flow-state-v3/prototypes/safari/RESULTS.md.

## 1. Decisions (Q0-Q5 resolved)

- **Q0 Architecture: Cooperative clean handover (`Coherent Tabs`)** [decided: agent design-lead 2026-12-01]
  Each tab runs a local synchronous Runtime (@plan.Runtime.O7) coordinated by `TabChannel` (`BroadcastChannel`),
  visible-only Web Locks (`navigator.locks`), per-tab reload grace, and strict IndexedDB claim fencing (`Store.load`).
  Why: solves background `Cmd+Click` lock theft, eliminated silent overwrite (`SecondTabConflict`), avoids Android
  Chrome's missing `SharedWorker`, avoids background-throttled RPC latency in active windows, preserves synchronous
  `0.2 ms` core turns, `useSyncExternalStore`, `Hydrate`, and `persist: true` Attempt durability simultaneously.
  Reverse: Leader-tab RPC over `BroadcastChannel` or naive last-opener `steal: true`.

- **No silent downgrade of persisted / shared-domain commits in `Second`** [decided: agent design-lead 2026-12-01].
  While a tab sits in `"Second"` (`SecondTabNoPersistence`), non-domain `persist: false` actors and reads run
  normally in tab-local memory, `BatchLanded` / `AnswerInvalidated` / `WorkAdvisory` arrive over `TabChannel`
  (`ReadObserved` reports network reads back to `Owner` with `afterBatchSeq`/`afterInvalidationEpoch`, and `ramOnly*`
  preserves them on `Promote` unless IDB `diskClaim > bootClaim`), and commits on `persist: true` actors AND shared
  Domain writes (when multi-tab persistence is configured) end `NotSent` with `NoPersistence` (@plan.Persistence.O7
  and @plan.Persistence.O3 no-downgrade invariant). Pure single-tab apps keep `persist: false` domain writes active.
  Why: executing un-acknowledged `/pay` commits loses `Attempt`s on reload, and unserialized domain writes in `Second`
  bypass `Owner`'s `RecordQueue` causing lost updates and `"SecondTabConflict"`.
  Reverse: allow unpersisted HTTP writes (@plan.Persistence.O6) inside `"Second"` with manual conflict resolution.

- **Keep `persist: boolean` (defer `persist: "tab"`)** [decided: agent design-lead 2026-12-01].
  With cooperative handover and clean `"useSaved"` promotion, `persist: true` actors follow active focus across tabs
  while `persist: false` actors remain untouched per tab; `persist: "tab"` (`sessionStorage`) is not added to v3
  (`Reopen if:` real apps show multi-tab drafts needing per-tab reload survival without cross-tab sharing; adding it
  later requires solving @spec.Host.R22 durable provider checks and `Duplicate Tab` storage cloning).
  Why: avoids dual-storage `Edge`/`Store` engines, `5 MB` quota traps, and `R22` mixed-durability contradictions.
  Reverse: add `persist: "tab"` backed by keyed tab storage and separate capture edge.

- **Q1 & Q2: Read-only boot, never hidden claim, sync reload grace** [decided: agent design-lead 2026-12-01]
  A booting tab with `hidden === true` (`Cmd+Click`) never acquires `ScopeLock` and never increments IDB `claim`; it
  reads confirmed `entity/*`, non-expired `answer/*`, and read-only `actor/*` snapshot via `Store.loadReadOnly`
  (`readonly` TX + `commit()`, marking entities named in saved `work/*` `Held` heads as advisory `uncertain` without
  emitting `Unknown Restored`). Reloading an `Owner` (`pagehide(persisted=false)`) records `{ tabId, scope, until }`
  in `localStorage` (`until = now + 300`); `tabId` persists in `sessionStorage` ONLY when
  `PerformanceNavigationTiming.type === "reload"` (so Chrome Duplicate Tab mints a fresh `tabId`). Existing `Second`
  peers hold off for `RELOAD_GRACE_MS` (`300 ms`) on unexpected owner `"closing"`, while fresh visible navigation (MPA
  `<a href>`) acquires free `ScopeLock` in `0 ms` with no active `OwnerAlive`.
  Why: stops `Cmd+Click` theft and background hijack on reload without breaking single-tab MPA links or stalling closes.
  Reverse: steal lock on every boot (`Q2 D`).

- **Q3-Q5: Cooperative yield vs terminal fence, escape hatch** [decided: agent design-lead 2026-12-01]
  1. When a visible, focused `"Second"` tab posts `RequestYield`, an unfocused `Owner` sets `yieldPending = true`,
     flushes `EdgePhase.Marked` debounce immediately if pending, and steps down once `Quiet && inFlightPersistedWrites
     === 0 && mail.size === 0` in strict order: `Input.StepDownSecond()` -> `Edge.pauseToInactive()` -> `Store.close()`
     -> async `lock.release()` -> attach `watchFree` & post `OwnerReleased("yield")`. On `Promote`, `Store.load`
     atomically reconciles live read-only `persist: true` incarnations from IDB (preserving React handles & all
     `persist: false` actors).
  2. Unexpected fencing (IDB `ConstraintError` on `fenced`, `TabMessage.Claimed(c2 > claim)`, unexpected lock loss,
     connection `closed`, or `freeze -> resume` verification failure) transitions `Owner` terminally to `Fenced`
     (`PersistenceStatus = "OwnershipLost"`): `EdgePhase.Closed()`, zero re-promotion in-place (ending `Q5 A`
     ping-pong), declining `sentBefore === false` sends/`Acknowledging` transitions as `NotSent { NoPersistence }` while
     keeping `Held` retries honest (`Unknown { StorageFailure }`, `Bug 2C` fixed).
  3. Export `PersistenceStatus` (`"Persisted" | "SecondTabNoPersistence" | "OwnershipLost" | "NoPersistence"`),
     `runtime.persistenceStatus()`, `runtime.claimPersistence({ steal? })`, and React `usePersistenceStatus()` +
     `useClaimPersistence()`.
  Why: atomic stepdown + reconcile eliminates split-brain and makes tab switching seamless; permanent `Fenced` stops
  zombie writes when memory diverged from disk.
  Reverse: stay permanent `"Second"` even after owner closes, or permit fenced re-promotion.

- **Safari 26.6 bfcache, Chrome `freeze`/`resume`, & Android Chrome** [decided: agent design-lead 2026-12-01]
  1. Flush dirty work on `visibilitychange: hidden` before `pagehide`. Issue zero IDB transactions inside
     `pagehide(persisted=true)` (avoids Safari 26.6 `12/12` hung bfcache read bug in
     code:packages/flow-state-v3/prototypes/safari/RESULTS.md). Transition `Edge` -> `Suspended` first (cancelling
     unfired `waitingCaptures` and buffering `deferredAnswers` / `needsRetryFlush`), call `Store.suspend()` (closing
     idle DB without terminal `Link.Closed`), close `TabChannel`, abort lock watchers, and release `ScopeLock`.
  2. Call `tx.commit()` and require `counts.succeeded === counts.made` on every IDB transaction (`Safari D1`).
  3. On `pageshow(persisted=true)`, `wasOwner: true` forces `location.reload()` (browser host; fresh reopen in Stories),
     while `wasOwner: false` (`Second`) syncs via `TabChannel` (`WhoIsOwner`/`SyncRequest` + `Marked("resume")`)
     preserving tab-local `persist: false` state!
  4. On Chrome `resume`: while `hidden()`, ex-`Owner` avoids acquiring `ScopeLock` (`Host.spec I42`), checks disk claim
     via `Store.loadReadOnly()` (entering `Fenced` if displaced, else stepping down cleanly to `Second`); when visible
     (`!hidden()`), acquires `ScopeLock` and runs `Store.verifyClaim()`: if valid, reopens `TabChannel`, calls
     `Edge.resume()`, marks placed `Answer`s `Marked("resume")`, and drains parked calls -> `Owner`; else `Fenced`.
  5. Zero `SharedWorker` anywhere; Android WebView and lockless `Unavailable` environments probe `WhoIsOwner` /
     `OwnerAlive` over `TabChannel` before calling `Store.load` (zero live foreground owner eviction).
  Why: matches empirical Safari 26.6 + Chrome 146 + Android Chrome constraints without browser-specific forks.
  Reverse: depend on `SharedWorker` or ignore `freeze`/`bfcache`.

- **Decline reason stability & configuration strictness** [decided: agent design-lead 2026-12-01].
  Keep existing `Decline` literal `"NoPersistence"` for `NotSent` endings in both `"Second"` and `"Fenced"` (avoiding
  breaking existing exhaustive `notSent:` mappers) while exposing `"OwnershipLost"` distinctly via `PersistenceStatus`,
  `Act.Reported`, and `inspect(runtime).persistence`; reject `persistence !== undefined && scope === undefined` at
  `runtimeSetup` intake instead of silently disabling persistence at `runtime.ts:277`.
  Why: keeps caller `notSent:` exhaustive matches stable while eliminating silent misconfiguration.
  Reverse: add `"OwnershipLost"` variant to `Decline`.

## 2. Exact Fixes for T115 `WriteLanes.I3` & Codebase Defects

1. **T115 `WriteLanes.I3` reload bug (`incarnations.ts:450,463`, `ledger.ts:559`, `tests/rules/places.ts:129-147`):**
   - Under `Fake.locks.absent()`, `second:1` holds `work` ack `B1` (`hold: "Out"`). `main:2` boots behind `B1` in step 4
     (`Fake.storage.release()`); `incarnations.install` calls `ledger.restore` (emitting `Ended(unknown Restored)`)
     before `ensure(..., "wake")` (emitting `Incarnated`), inverting `Evidence` order, while `tests/rules/places.ts`
     keyed `started` by actor name alone (`second:1` step 0) and masked the order defect with `StepData.$is("reload")`.
   - **Fix:** Split `ledger.restore` so owed rows populate `world.owed` silently before `ensure(..., "wake")`
     (`Incarnated`), then emit derived `Act.Ended` and `Act.RowWaits` strictly after `Incarnated` and before
     `ledger.start` (`RowQueued`), stamped by boot origin so same-step `serve.drain()` runtime endings never collide
     under `atStart`; key `atStart` by `(openOrder, actorName)` and delete the `StepData.reload` bypass.
2. **Bug 2A (`edge-table.ts:212-225`):** `afterRefusal` bypassed `backoff` whenever `waiting.tickets.length > 0`, and
   `close(forget: true)` must answer every `waiting` ticket `false` and clear `waiting.again` retries so disposal ends
   cleanly inside `disposalBound`.
3. **Bug 2B (`edge.ts:84-91`):** On `headRefused("fenced" | "closed")`, move to `Closed` and dispatch `options.lost()`
   **before** `options.answered()` in the same step so `world.ownership = "Fenced"` (`persistence = false`) activates
   before promoted lane waiters run!
4. **Bug 2C (`lane-moves.ts:231-243, 406-407`):** Only `sentBefore === false` (`!resend` in `flush` and
   `Acknowledging` `HeadLanded`) declines `NotSent { NoPersistence }` when `!persisted` (including `world.ownership`
   in `"Second" | "Fenced"` for persisted actors and shared domain writes); `Held` `O.x.retry()` and `Recapturing`
   `HeadLanded` (`sentBefore === true`) stay `Held` and settle `Unknown { StorageFailure }` so reload stays honest!
5. **Single-source status (`evidence-log.ts:34,41,80`):** Delete write-once `let secondTab = false` latch; derive
   `RuntimeCut.persistence` cleanly from `world.ownership`.

## 3. Public API Before / After (Complete TypeScript)

### Before (Current v3)
- `inspect(runtime).persistence` only returns `"Persisted" | "NoPersistence" | "SecondTabNoPersistence"` via the
  permanent `evidence.secondTab()` latch (`src/host/inspect-cut.ts:142`).
- Opening Tab 2 permanently strands it on `"SecondTabNoPersistence"` even after Tab 1 closes, freezes, or switches
  focus; React hooks lack live persistence status and `claimPersistence()` control; `onPagehide`/`onPageshow` ignore
  `persisted`, `freeze`, and `resume`.

### After (Complete App, Service, Component & Persistence Config — No Omissions)

```tsx
// existing: Context, Effect, Layer, Schema, actorRef, app, definition, machine, transaction, domain, entity, write,
//           runtimeSetup, layerIndexedDb, Flow, FlowProvider, useActorByRef, useView
// NEW: PersistenceStatus, PersistenceClaimOptions, Runtime.persistenceStatus, Runtime.claimPersistence,
//      usePersistenceStatus, useClaimPersistence, Store.{loadReadOnly,suspend,verifyClaim,close}, TabChannel
// user-defined: TaskItem, TaskApiError, TaskService, TaskServiceLive, toggleTaskTx, TaskDomain, TaskBoardDef,
//               TaskBoardMachine, boardRef, tasksApp, tasksSetup, SyncBanner, AppShell
import { Context, Effect, Layer, Schema } from "effect";
import { useState } from "react";
import {
  actorRef,                                          // existing
  app,                                               // existing
  definition,                                        // existing
  domain,                                            // existing
  entity,                                            // existing
  Flow,                                              // existing
  machine,                                           // existing
  type PersistenceClaimOptions,                      // NEW
  type PersistenceStatus,                            // NEW
  runtimeSetup,                                      // existing
  transaction,                                       // existing
  write,                                             // existing
} from "flow-state";
import { layerIndexedDb } from "flow-state/persistence";       // existing
import {
  FlowProvider,                                      // existing
  useActorByRef,                                     // existing
  useClaimPersistence,                               // NEW
  usePersistenceStatus,                              // NEW
  useView,                                           // existing
} from "flow-state/react";

export const TaskItem = entity({                     // existing
  id: "Tasks/Item",
  fields: {
    id: Schema.String,
    done: Schema.Boolean,
    rev: Schema.Number,
  },
  primaryKey: "id",
  version: "rev",
});

export class TaskApiError extends Schema.TaggedError<TaskApiError>()("TaskApiError", {
  reason: Schema.String,
}) {}

export class TaskService extends Context.Service<
  TaskService,
  {
    readonly toggle: (
      input: { readonly id: string; readonly done: boolean; readonly rev: number },
      idempotencyKey: string,
    ) => Effect.Effect<{ readonly rev: number }, TaskApiError>;
  }
>()("Tasks/Service") {}

export const TaskServiceLive = Layer.succeed(
  TaskService,
  TaskService.of({
    toggle: (input, idempotencyKey) =>
      Effect.tryPromise({
        try: async () => {
          const response = await fetch(`/api/tasks/${encodeURIComponent(input.id)}`, {
            method: "PATCH",
            headers: {
              "content-type": "application/json",
              "idempotency-key": idempotencyKey,
              "if-match": String(input.rev),
            },
            body: JSON.stringify({ done: input.done }),
          });
          if (!response.ok) throw new Error(String(response.status));
          return (await response.json()) as { readonly rev: number };
        },
        catch: (e) => new TaskApiError({ reason: String(e) }),
      }),
  }),
);

export const toggleTaskTx = transaction({            // existing
  id: "Tasks/toggle",
  input: { id: Schema.String, done: Schema.Boolean, rev: Schema.Number },
  output: Schema.Struct({ rev: Schema.Number }),
  key: ["id"],
  concurrency: "serialize",
  guarded: true,
  services: [TaskService],
  commit: (input, { attempt }) =>
    Effect.flatMap(TaskService, (svc) => svc.toggle(input, attempt.id)),
});

export const TaskDomain = domain("Tasks", {          // existing
  toggle: write(toggleTaskTx)
    .predicts(({ input }) => TaskItem.patch({ id: input.id }, { done: input.done }))
    .confirms(({ input, output }) => TaskItem.delta({ id: input.id }, { done: input.done, rev: output.rev })),
});

export const TaskBoardDef = definition({             // existing
  id: "Tasks/Board",
  persist: true,                                     // existing
  states: ["Active"],
  memory: { lastDecline: Flow.initial(Schema.String, "") },
  events: {
    Toggle: { id: Schema.String, done: Schema.Boolean, rev: Schema.Number },
    ClearDecline: {},
  },
  internalEvents: {
    Toggled: {},
    NotSentNotice: { tag: Schema.String },
  },
  operations: ({ E }) => ({
    tasks: TaskDomain.outcomes({
      toggle: {
        success: E.Toggled,
        failure: { TaskApiError: Flow.ignore },
        unknown: Flow.ignore,
        notSent: E.NotSentNotice.from((e) => ({ tag: e._tag })),
      },
    }),
  }),
});

export const TaskBoardMachine = machine(TaskBoardDef, ({ S, O }) => ({
  default: S.Active,
  states: {
    Active: {
      on: {
        Toggle: { actions: [O.tasks.toggle.commit(({ event }) => event)] },
        NotSentNotice: { updateMemory: ({ event }) => ({ lastDecline: event.tag }) },
        ClearDecline: { updateMemory: () => ({ lastDecline: "" }) },
      },
    },
  },
}));

export const boardRef = actorRef(TaskBoardMachine, "main"); // existing

export const tasksApp = app({                        // existing
  id: "tasks-app",
  machines: { board: TaskBoardMachine },
});

export const tasksSetup = runtimeSetup({             // existing
  app: tasksApp,
  scope: "workspace-1",
  persistence: { captureMs: 0 },
  services: Layer.merge(TaskServiceLive, layerIndexedDb()),
});

export function SyncBanner(props: { readonly options?: PersistenceClaimOptions }) {
  const status: PersistenceStatus = usePersistenceStatus();       // NEW hook
  const claimPersistence = useClaimPersistence();                 // NEW hook
  const board = useActorByRef(boardRef);                          // existing
  const notice = useView(board, (s) => s.memory.lastDecline);     // existing
  const [claimError, setClaimError] = useState<string | null>(null);

  if (status === "OwnershipLost") {
    return (
      <button type="button" onClick={() => window.location.reload()}>
        Active in another window ({status}). Reload to resume saving.
      </button>
    );
  }

  if (status === "SecondTabNoPersistence") {
    return (
      <button
        type="button"
        onClick={() => {
          setClaimError(null);
          void claimPersistence({ steal: props.options?.steal ?? false })
            .then((next) => {
              if (next === "SecondTabNoPersistence") {
                setClaimError("Other tab is still actively saving");
              }
            })
            .catch((err) => setClaimError(String(err)));
        }}
      >
        Another tab is busy saving ({notice || claimError || "read-only"}). Switch persistence here
      </button>
    );
  }

  return null;
}

export function AppShell() {
  return (
    <FlowProvider setup={tasksSetup}>
      <SyncBanner />
    </FlowProvider>
  );
}
```

### Added vs Dropped Public/Host Items

- **Added:** `PersistenceStatus`, `PersistenceClaimOptions`, `Runtime.persistenceStatus()`,
  `Runtime.claimPersistence()`, React `usePersistenceStatus()` & `useClaimPersistence()`, optional
  `Store.{loadReadOnly,suspend,verifyClaim,close}`, `TabChannel`, `OwnershipPhase`,
  `EdgePhase.{Inactive,Suspended}`, `ScopeClaims.{acquire,watchFree,reloadGraceRemainingMs,markReloading,
  clearReloading}`, `Host` `freeze`/`resume`/`bfcache`/`focus` events, `Fake.locks.{silentLose,reject,absent}`,
  `Fake.storage.failComplete`, Story `focus`, `openTab({ hidden })`, `claimPersistence`, and
  `hide`/`show({ persisted })`.
- **Dropped / Refused:** `evidence-log.ts` write-once `secondTab` latch; silent `.catch(() => ({ owned: true }))`
  in `browser.ts`; silent `persistence = false` on missing `scope`; uncommitted IDB TX inside
  `pagehide(persisted=true)`; automatic `steal: true` on boot.

## 4. State Inventory & Total Transition Tables

### 4.1 Single Owners
1. **Tab ID & Reload Grace (`browser.ts`):** `tabId` (reused from `sessionStorage` iff
   `PerformanceNavigationTiming.type === "reload"`, else fresh UUID); reload grace `{ tabId, scope, until }` (`300 ms`)
   in `localStorage` (`Result.try`). Owned by browser `ScopeClaims`.
2. **`OwnershipPhase` (`src/host/ownership.ts`):** `Disabled | Claiming | Owner(claim, lock, yieldPending) |
   Second(bootClaim) | SteppingDown(reclaim) | Frozen(wasOwner, claim) | Fenced | Closing`. Owned by
   `ownership.ts`; drives Core `Input.{Boot,Promote,StepDownSecond,StoreLost}` and `subscribePersistence`.
3. **`EdgePhase` (`src/host/edge-table.ts`):** `Inactive | Quiet | Marked | Out | Backoff | Suspended { waiting,
   flying, hiddenRetried, deferredAnswers, needsRetryFlush } | Closed`. Owned by `edge-table.ts` / `edge.ts`.
4. **IDB Connection (`Link` in `indexeddb.ts`):** `Unopened | Opening | OpenReadOnly(db, claim) | OpenOwner(db,
   claim) | Suspended(claim) | Closed | Unavailable`. Owned by `indexeddb.ts`.
5. **`Core.World.ownership` (`src/core/step.ts`):** `"SingleTab" | "Disabled" | "Owner" | "Second" | "Fenced"`. Owned by
   `step.ts`; read by `persist.ts`, `lane-moves.ts`, `inspect-cut.ts`.
6. **`TabChannel` (`src/host/tab-channel.ts`):** `BroadcastChannel("flow-state/" + app + "/" + scope)` with validated
   messages `Claimed | RequestYield | OwnerReleased | WhoIsOwner | OwnerAlive | BatchLanded | ReadObserved |
   AnswerInvalidated | WorkAdvisory | SyncRequest | ScopeCleared`. Owned by `tab-channel.ts`.

### 4.2 Cooperative Handover & Lifecycle Transition Table
1. **`Claiming` + `BootReady`:**
   - `hidden === true` (`Cmd+Click`) -> `Second(c)`: `Store.loadReadOnly`, open `TabChannel`, `Boot(SecondSnapshot)`.
   - Visible + `ScopeLock.acquire` `Busy` -> `Second(c)`: wait foreign `reloadGrace` BEFORE `watchFree`,
     `Store.loadReadOnly`, `Boot(SecondSnapshot)`.
   - Visible + (`Acquired` or `Unavailable` with zero `OwnerAlive` after `50 ms` `WhoIsOwner`) -> `Store.load`: on ok ->
     `Owner(claim)`, `TabChannel.post(Claimed)`, `Boot(Loaded)`; on refusal -> `Disabled`, close/release, `Boot`.
2. **`Owner` + Lifecycle Events:**
   - `Hidden` -> drain synchronously + `Edge.step(Hidden)` (persists before user switches away).
   - `Pagehide(persisted=false)` -> `markReloading(300)`, sync drain + `Edge.step(Pagehide)`,
     `post(OwnerReleased("closing", { until }))`, close `TabChannel`, `Store.close()` on flush, release -> `Closing`.
   - `Pagehide(persisted=true)` (bfcache) / `Freeze` -> `Edge.step(Suspend)` FIRST (cancel unfired `waitingCaptures`),
     `Store.suspend()`, release lock, `post(OwnerReleased("bfcache" | "freeze"))`, close `TabChannel`, park calls ->
     `Frozen(wasOwner: true)`.
   - `RequestYield` (or `FlushComplete` when `yieldPending`): if `!focused` & busy, set `yieldPending = true` & flush
     `Marked` or `Backoff`; once `Quiet && inFlight === 0 && mail.size === 0` (`SteppingDown(reclaim: false)`), run
     `Input.StepDownSecond` -> `Edge.pauseToInactive` -> `Store.close` -> async `lock.release` -> post
     `OwnerReleased("yield")` -> `Second` (checking `reclaim` if `Focus` returned).
   - `TabMessage.Claimed(c2 > claim)` / `EdgeLost("fenced" | "closed")` / `LockLost` -> **`Fenced` (terminal)**:
     **`Input.StoreLost` FIRST** (`Bug 2B`: `world.ownership = "Fenced"` before waiters advance!), then `Edge.close()`,
     `Store.close()`, release lock, close `TabChannel`.
3. **`Frozen(wasOwner)` + Resume:**
   - `Pageshow(persisted=true)` -> `wasOwner: true` reloads (`location.reload()` / reboot); `wasOwner: false` (`Second`)
     reopens `TabChannel`, syncs (`WhoIsOwner`/`SyncRequest` + `Marked("resume")`), preserving `persist: false` state.
   - `Resume` (`wasOwner: true`): while `hidden()` (`Host.spec I42`) checks claim via `Store.loadReadOnly()` (`Fenced`
     on mismatch, else `StepDownSecond -> Second`); when `!hidden()`, `ScopeLock.acquire` + `Store.verifyClaim()` (`ok`
     -> `Edge.resume()` + `Marked("resume")` -> `Owner`, else `Fenced`).
   - `Resume` (`wasOwner: false`) -> reopen `TabChannel`, probe `WhoIsOwner`, evaluate promotion cleanly.
4. **`Second` + Visible/Focus/LockFree/Pagehide/ScopeCleared:**
   - Wait foreign `"closing"` reload grace (`<= 300 ms`) via timer BEFORE calling `ScopeLock.acquire` / `watchFree`
     (`0 ms` on `"yield"` or fresh navigation). Once `visible && grace === 0`, focused peer posts `RequestYield`;
     `ScopeLock` acquired -> `Store.load` -> `Input.Promote({ records, diskClaim })` (reconciling `persist: true`
     incarnations from disk, dropping `ramOnly*` on `diskClaim > bootClaim`, checking `afterBatchSeq` /
     `afterInvalidationEpoch`, `Incarnated -> Ended(Restored)`) -> `Owner`.
   - `SteppingDown` handles `Focus`/`Claimed`/`LockLost`/`Pagehide`/`Freeze`; `Fenced` refuses `Promote`/`Resume` and
     closes `TabChannel` on `Pagehide`/`Freeze`.

## 5. Multi-Tab x EntityStore Cohesive Seam Summary
*(Detailed in @proposal.entity-store-rev3 and unified inside @spec.Host and @spec.EntityStore.)*
1. **`BatchLanded` & `ReadObserved` (`TabChannel`):** `Owner` broadcasts committed `SavedEntityField`s (`{ value |
   absent }`, optional `Tombstone.version`) and `SavedAnswer`s plus actor position snapshots; `Second` broadcasts clean
   network `Read` results (`ReadObserved`) to `Owner` and tracks `ramOnly*` across `Promote`.
2. **`AnswerInvalidated` & No N-Tab Repair Storm:** `Owner` shares invalidations; hidden `Second` tabs set `staleAfter =
   Marked("peer")` without launching concurrent `RepairChain` storms.
3. **`WorkAdvisory`:** `Owner` broadcasts full-replacement `heldKeys` on `Held`/`Overdue` claims; `Second` surfaces
   `uncertain: true` without stealing `AttemptId`s or launching duplicate `ForcedRepair`s.
4. **Promote & Fenced Cleanup:** `Promote` reconciles live `persist: true` incarnations from IDB, merges fresher
   `ramOnly*`, clears `remoteHeldKeys`, and calls `carrierOf(ek)` (`Bug 5C` + `Adopt` `restoredHeld`); `Fenced` stops
   `Acknowledging` calls cleanly, keeps `Held` retries honest (`Bug 2C`), and marks placed answers stale honestly.
