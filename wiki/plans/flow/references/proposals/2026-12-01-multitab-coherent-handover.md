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
  normally in tab-local memory, claim-scoped `BatchLanded` / `AnswerInvalidated` / `WorkAdvisory` / `SyncResponse`
  arrive over `TabChannel` (`RepairHeap` background retries stay suppressed across all `Second` tabs while an active
  `Owner` exists; `ReadObserved` reports network reads back to `Owner` with `{ afterBatchSeq, afterInvalidationEpoch }`
  where `Owner` checks `ownerLastTouchSeq[ek] <= afterBatchSeq` across all parts and `.carries` plus
  `afterInvalidationEpoch`, applying with `isPeerObserved: true` so peer reads never confirm `Owner` writes, and
  `ramOnly*` preserves fresher reads on `Promote` unless IDB `priorClaim > bootClaim` — defaulting `priorClaim` to
  `Number.MAX_SAFE_INTEGER` on custom `Store`s — or an intervening `Claimed`), and commits on `persist: true` actors
  AND shared Domain writes (when multi-tab persistence is configured) end `NotSent` with `NoPersistence`
  (@plan.Persistence.O7 and @plan.Persistence.O3 no-downgrade invariant). Pure single-tab apps keep `persist: false`
  domain writes active.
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
  peers hold off for `RELOAD_GRACE_MS` (`300 ms`) on unexpected owner `"closing"` (ignoring timers while hidden, and on
  re-showing recomputing remaining grace `Math.max(0, until - now)` from `{ until }` — never erasing `{ until }`
  early!), while fresh visible navigation (MPA `<a href>`) acquires free `ScopeLock` in `0 ms` with no active
  `OwnerAlive`.
  Why: stops `Cmd+Click` theft and background hijack on reload without breaking single-tab MPA links or stalling closes.
  Reverse: steal lock on every boot (`Q2 D`).

- **Q3-Q5: Cooperative yield vs terminal fence, escape hatch** [decided: agent design-lead 2026-12-01]
  1. When a visible, focused `"Second"` tab posts `RequestYield`, an unfocused `Owner` sets `yieldPending = true`,
     flushes `EdgePhase.Marked` debounce immediately if pending (`Edge.flushNow`), and steps down once `Quiet &&
     inFlightPersistedWrites === 0 && inFlightSharedDomainWrites === 0 && mail.size === 0 && deferredAnswers.length ===
     0` (`SteppingDown` guarded by `lockGen`, zero `deferredAnswers`) in strict order: `Input.StepDownSecond()`
     (releasing `persisted(actor)` RAM `Held`/`WaitRecord` claims & queues into `remoteHeldKeys`),
     `Edge.pauseAndDrain()`, `Store.close()`, async `lock.release()`, attach `watchFree`, and post
     `OwnerReleased("yield")`. On `Promote`, `Store.load` returns `{ records, claim, priorClaim, scopeEpoch }`
     (`priorClaim` defaults to `Number.MAX_SAFE_INTEGER` and `scopeEpoch` to `0` on custom `Store`s), calls
     `Edge.promote()` BEFORE `Input.Promote`, and atomically reconciles live read-only `persist: true` incarnations from
     IDB (preserving React handles & all `persist: false` actors; queueing `Marked("peer") || Marked("resume")`
     non-`.staleOnChange()` answers).
  2. Unexpected fencing (IDB `ConstraintError` on `fenced`, foreign `TabMessage.Claimed({ tabId, claim: c2 >= claim })`,
     unexpected lock loss, connection `closed`, or `freeze -> resume` verification failure) transitions `Owner`
     terminally to `Fenced` (`PersistenceStatus = "OwnershipLost"`): **`Input.StoreLost()` FIRST** (before
     `Edge.close()` and `Store.close()`!), zero re-promotion in-place (ending `Q5 A` ping-pong), declining `sentBefore
     === false` sends/`Acknowledging` transitions as `NotSent { NoPersistence }` while keeping `Held` retries honest
     (`Unknown { StorageFailure }`, `Bug 2C` fixed).
  3. Export `PersistenceStatus` (`"Persisted" | "SecondTabNoPersistence" | "OwnershipLost" | "NoPersistence"`),
     `runtime.persistenceStatus()`, `runtime.claimPersistence({ steal? })` (always resolving `PersistenceStatus` —
     including `"OwnershipLost"` in `Fenced` and `"NoPersistence"` in `Disabled` — and failing `StorageFailure` only on
     IDB/lock I/O errors), and React `usePersistenceStatus()` + `useClaimPersistence()`.
  Why: atomic stepdown + reconcile eliminates split-brain and makes tab switching seamless; permanent `Fenced` stops
  zombie writes when memory diverged from disk.
  Reverse: stay permanent `"Second"` even after owner closes, or permit fenced re-promotion.

- **Safari 26.6 bfcache, Chrome `freeze`/`resume`, & Android Chrome** [decided: agent design-lead 2026-12-01]
  1. Flush dirty work on `visibilitychange: hidden` before `pagehide`. Issue zero IDB transactions inside
     `pagehide(persisted=true)` (avoids Safari 26.6 `12/12` hung bfcache read bug in
     code:packages/flow-state-v3/prototypes/safari/RESULTS.md). Transition `Edge.suspend()` -> `Suspended` FIRST
     (folding `flying` to `Carried { marked }`, cancelling unfired `waitingCaptures`, buffering `deferredAnswers` /
     `needsRetryFlush`; `driver` skips queued `Capture` while `Suspended`), call `Store.suspend()` (even in `Second`
     holding `OpenReadOnly`, closing idle DB without terminal `Link.Closed`; `Store.load`/`loadReadOnly` reopen cleanly
     from `Suspended`), close `TabChannel`, abort lock watchers, and release `ScopeLock`.
  2. Call `tx.commit()` and require `counts.succeeded === counts.made` on every IDB transaction (`Safari D1`), using
     explicit `Transaction(mode)` (`"readonly"` vs `"readwrite"`).
  3. On `pageshow(persisted=true)`, `wasOwner: true` forces `location.reload()` (browser host; fresh reopen in Stories),
     while `wasOwner: false` (`Second`) runs `Store.loadReadOnly()` (`{ records, claim, scopeEpoch }`, firing
     `Input.ScopeCleared()` when `!pendingBoot && scopeEpoch !== bootScopeEpoch` and ALWAYS reconciling disk
     records!) + reopens `TabChannel` (`WhoIsOwner`/`SyncRequest` + `Marked("resume")`) preserving tab-local
     `persist: false` state and resuming `driver.admit()` -> `Second` (promoting if visible & lock free).
  4. On Chrome `resume`: while `hidden()`, ex-`Owner` avoids acquiring `ScopeLock` (`Host.spec I42`), checks disk claim
     via `Store.loadReadOnly()`: iff `!fenced && diskClaim === claim && flying.length === 0 && waiting.isNone() &&
     deferredAnswers.length === 0 && inFlightPersistedWrites === 0 && inFlightSharedDomainWrites === 0`, steps down
     cleanly via `Input.StepDownSecond()` -> `Edge.pauseAndDrain()` -> `Store.close()`, marks placed `Answer`s
     `Marked("resume")`, and resumes `driver.admit()` -> `Second` (preserving future `Promote`), else enters terminal
     `Fenced` (`Input.StoreLost()` FIRST before `Edge.close()` + `Store.close()`); when visible (`!hidden()`), holds
     `verifyingClaim` across `ScopeLock` + `Store.verifyClaim()`: if `!fenced && ok && !hidden()`, reopens
     `TabChannel`, calls `Edge.resume()` (checking `roomBehind(flying)` and `(waiting.marked ||
     waiting.tickets.length === 0) ? Some(now + C) : None`),
     marks placed `Answer`s `Marked("resume")`, and resumes `driver.admit()` -> `Owner`; else `Input.StoreLost()` FIRST
     -> `Edge.close()` -> `Store.close()` -> `Fenced`.
  5. Zero `SharedWorker` anywhere; Android WebView and lockless `Unavailable` environments probe `WhoIsOwner` +
     `ClaimAttempt(tabId, createdAt, hasInFlightLoad, promoting)` tie-break (prioritizing `hasInFlightLoad === true`) over `TabChannel` before calling `Store.load` (zero live foreground
     owner eviction); once `"closing"` ends cleanly or no `OwnerAlive` answers, lockless visible `Second` promotes cleanly
     via `ClaimAttempt` tie-break (`Host.spec` `Second` + lockless promote).
  Why: matches empirical Safari 26.6 + Chrome 146 + Android Chrome constraints without browser-specific forks.
  Reverse: depend on `SharedWorker` or ignore `freeze`/`bfcache`.

- **Decline reason stability, `OwnershipLost` catalog code, & configuration strictness** [decided: agent design-lead 2026-12-01].
  Keep existing `Decline` literal `"NoPersistence"` for multi-tab `Second`/`Fenced` `NotSent` endings (avoiding breaking
  existing exhaustive `notSent:` mappers; `world.storeDisabled` separately emits `"ModuleDisabled"`) while adding
  `OwnershipLost` to `CATALOG` (`core/catalog.ts`) and exposing `"OwnershipLost"` distinctly via `PersistenceStatus`,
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
   (`Input.StoreLost()`) **before** `Edge.close()` / `Store.close()` / `options.answered()` in the same step so
   `world.ownership = "Fenced"` (`persistence = false`) activates before promoted lane waiters run!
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
// existing: Context, Effect, Layer, Option, Schema, actorRef, app, definition, machine, transaction, domain, entity,
//           write, runtimeSetup, layerIndexedDb, Flow, FlowProvider, useActorByRef, useView
// NEW: PersistenceStatus, PersistenceClaimOptions, Runtime.persistenceStatus, Runtime.claimPersistence,
//      usePersistenceStatus, useClaimPersistence, Store.{loadReadOnly,suspend,verifyClaim,close}
// user-defined: TaskItem, TaskApiError, TaskService, TaskServiceLive, toggleTaskTx, TaskDomain, TaskBoardDef,
//               TaskBoardMachine, boardRef, tasksApp, tasksSetup, SyncBanner, AppShell
import { Context, Effect, Layer, Option, Predicate, Schema } from "effect";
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
      input: { readonly id: string; readonly done: boolean },
      idempotencyKey: string,
      ifMatch: number | undefined,
    ) => Effect.Effect<{ readonly rev: number }, TaskApiError>;
  }
>()("Tasks/Service") {}

export const TaskServiceLive = Layer.succeed(
  TaskService,
  TaskService.of({
    toggle: (input, idempotencyKey, ifMatch) =>
      Effect.tryPromise({
        try: async () => {
          const response = await fetch(`/api/tasks/${encodeURIComponent(input.id)}`, {
            method: "PATCH",
            headers: {
              "content-type": "application/json",
              "idempotency-key": idempotencyKey,
              ...(ifMatch !== undefined ? { "if-match": String(ifMatch) } : {}),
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
  input: { id: Schema.String, done: Schema.Boolean },
  output: Schema.Struct({ rev: Schema.Number }),
  key: ["id"],
  concurrency: "serialize",
  guarded: true,                                     // EntityStore populates `basedOn` from confirmed version
  services: [TaskService],
  commit: (input, { attempt, basedOn }) =>
    Effect.flatMap(TaskService, (svc) =>
      svc.toggle(input, attempt.id, Option.getOrUndefined(Option.filter(basedOn, Predicate.isNumber))),
    ),
});

export const TaskDomain = domain("Tasks", {          // existing
  toggle: write(toggleTaskTx)
    .fields(TaskItem, ["done"])
    .predicts(({ input }) => TaskItem.patch({ id: input.id }, { done: input.done }))
    .confirms(({ input, output }) => TaskItem.delta({ id: input.id }, { rev: output.rev })), // partial PATCH omits done -> Confirming confirms
});

export const TaskBoardDef = definition({             // existing
  id: "Tasks/Board",
  persist: true,                                     // existing
  states: ["Active"],
  memory: { lastDecline: Flow.initial(Schema.String, "") },
  events: {
    Toggle: { id: Schema.String, done: Schema.Boolean },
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
  const board = useActorByRef(boardRef, {});                      // existing (`{}` guarantees non-null Actor)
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
              if (next === "Persisted") send(ClearDecline());
              else if (next === "SecondTabNoPersistence") {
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
  `Runtime.claimPersistence()` (resolves `PersistenceStatus`, fails `StorageFailure` only on IDB/lock I/O errors),
  React `usePersistenceStatus(): PersistenceStatus` & `useClaimPersistence(): (options?: PersistenceClaimOptions) =>
  Promise<PersistenceStatus>`, optional `Store.{loadReadOnly,suspend,verifyClaim,close}` (plus `Transaction(mode)`
  distinguishing `"readonly"` vs `"readwrite"` and `{ records, claim, priorClaim, scopeEpoch }` on `load` with custom
  `Store` default `priorClaim = Number.MAX_SAFE_INTEGER`, `scopeEpoch = 0`), internal host `TabChannel`,
  `OwnershipPhase`, `EdgePhase.{Inactive,Suspended}`,
  `ScopeClaims.{acquire,watchFree,reloadGraceRemainingMs,markReloading,clearReloading}`, `OwnershipLost` in `CATALOG`,
  `Host` `freeze`/`resume`/`bfcache`/`focus` events, `Fake.locks.{silentLose,reject}` (extending existing
  `Fake.locks.absent`), `Fake.storage.failComplete`, Story `focus`, `openTab({ hidden })`, `claimPersistence`, and
  `hide`/`show({ persisted })`.
- **Dropped / Refused:** `evidence-log.ts` write-once `secondTab` latch; silent `.catch(() => ({ owned: true }))`
  in `browser.ts`; silent `persistence = false` on missing `scope`; uncommitted IDB TX inside
  `pagehide(persisted=true)`; automatic `steal: true` on boot.

## 4. State Inventory & Total Transition Tables

### 4.1 Single Owners
1. **Tab ID & Reload Grace (`browser.ts`):** `tabId` (reused from `sessionStorage` iff
   `PerformanceNavigationTiming.type === "reload"`, else fresh UUID); reload grace `{ tabId, scope, until }` (`300 ms`)
   in `localStorage` (`Result.try`). Owned by browser `ScopeClaims`.
2. **`OwnershipPhase` (`src/host/ownership.ts`):** `Disabled | Claiming(storeLoadStarted, hiddenDuringLoad,
   lockLostDuringLoad, frozenDuringLoad, disposedDuringLoad, pendingBootError, latestForeignClaim,
   foreignClaimDuringLoad, pendingResumeKind, peerRequestedYield) | Owner(claim, lock, scopeEpoch, focused,
   yieldPending, peerRequestedYield) | Second(bootClaim, latestClaim, interveningClaimed, bootScopeEpoch,
   scopeClearedPending, promoting, promoteGen, promotingLoadStarted, abortedBy, claimDuringPromote,
   lockLostDuringPromote, peerRequestedYield) | SteppingDown(storeClosed, reclaim, scopeClearedPending, bootScopeEpoch,
   claim, lockGen) | Frozen(wasOwner, claim, fenced, scopeEpoch, pendingBoot, pendingBootError, pendingBootRecords,
   pendingPromoteAwait, pendingPromoteLoad, bootClaim, interveningClaimed, scopeClearedPending, verifyingClaim,
   verifyInterrupted, pendingResumeKind) | Fenced | Closing(forgetRequested, lockReleased)`. Owned by `ownership.ts`;
   drives Core `Input.{Boot,Promote,StepDownSecond,StoreLost,ScopeCleared,MarkResume}` and `subscribePersistence`.
3. **`EdgePhase` (`src/host/edge-table.ts`):** `Inactive | Quiet | Marked | Out { ..., yieldRetried } | Backoff { ...,
   yieldRetried } | Suspended { waiting, flying: Carried[], hiddenRetried, yieldRetried, deferredAnswers,
   needsRetryFlush } | Closed` (multi-tab persistent runtime starts `Inactive` and enters `Quiet` via
   `Edge.promote()`, while `Carried` tracks `marked?: boolean`; `suspend` folds uncaptured `Out.flying` into
   `waiting`; `driver.ts` guards `edge.canCapture()` BEFORE `step(Capture)` and re-loops before checking `asked` /
   `yieldPending`; `Edge`'s `onQuiet` hook fires `coordinator.onFlushComplete()` AFTER `answered` whenever `Edge` settles
   to `Quiet`, fixing ticketless `AcceptLater` yields; `resume` assigns the resolved `Out`/`Quiet` phase BEFORE calling
   `options.answered`/`onQuiet`, checking `roomBehind(flying)` and `(waiting.marked || waiting.tickets.length === 0) ?
   Some(now + C) : None`; `pauseAndDrain` handles `Quiet | Suspended | Inactive -> Inactive`). Owned by `edge-table.ts`
   / `edge.ts`.
4. **IDB Connection (`Link` in `indexeddb.ts`):** `Unopened | Opening { waitKind, priorSuspended } | OpenReadOnly(db,
   claim) | OpenOwner(db, claim) | Suspended(claim: Option<number>, wasOwner: boolean) | Closed | Unavailable |
   Disposed` (`layerMemory()` starts `Unopened`; `load` & `loadReadOnly` & `verifyClaim` reopen cleanly from
   `Suspended` or clean `Closed` via `Opening`; `suspend` preserves `priorSuspended` when interrupting a reopen or sets
   `Suspended(claim, wasOwner)` before `db.close()` so `db.onclose` never marks `Disposed`, failing initial `Opening`
   `"aborted"` -> `Suspended(None, false)`; reopen failure transitions `Disposed` ONLY when `Link.$is("Opening")` so
   `suspend()` isn't overwritten; cooperative `close` fails `Opening` `"closed"` FIRST; `Disposed` is terminal). Owned
   by `indexeddb.ts`.
5. **`Core.World.ownership` (`src/core/world.ts:555-606`):** `"SingleTab" | "Disabled" | "Owner" | "Second" |
   "Fenced"`. Owned by `step.ts`; read by `persist.ts`, `lane-moves.ts`, `entity-store.ts`, `inspect-cut.ts`.
6. **`TabChannel` (`src/host/tab-channel.ts`):** `BroadcastChannel("flow-state/" + app + "/" + scope)` with
   claim-scoped validated messages `Claimed({ tabId, claim }) | RequestYield | YieldDeclined({ claim }) | OwnerReleased
   | WhoIsOwner | OwnerAlive | ClaimAttempt(tabId, createdAt, hasInFlightLoad, promoting) | BatchLanded | ReadObserved
   | AnswerInvalidated | WorkAdvisory | SyncRequest | SyncResponse | ScopeCleared({ claim, scopeEpoch })`. Owned by
   `tab-channel.ts`.

### 4.2 Cooperative Handover & Lifecycle Transition Table
1. **`Claiming` + `BootReady` / Interrupts (split on `!storeLoadStarted` vs `storeLoadStarted`):**
   - `hidden === true` (`Cmd+Click`) -> `Second(claim, scopeEpoch)`: `Store.loadReadOnly` (refusal -> `Store.close()` ->
     `Boot(Refused)` -> `Disabled`), open `TabChannel`, `Boot(SecondSnapshot)` storing `bootClaim`.
   - Visible + `ScopeLock.acquire` `Busy` -> `Second(claim, scopeEpoch)`: wait foreign `reloadGrace` BEFORE `watchFree`,
     `Store.loadReadOnly` (refusal -> `Store.close()` -> `Boot(Refused)` -> `Disabled`), `Boot(SecondSnapshot)`.
   - Visible + (`Acquired`, re-checking `!hidden() && phase === "Claiming"`, or `Unavailable` with
     `WhoIsOwner`/`ClaimAttempt(tabId, createdAt, false, false)` prioritizing `hasInFlightLoad === true` before
     `(createdAt, tabId)` & `!hidden()` check after probe) -> mark `storeLoadStarted = true`, `Store.load`: on ok ->
     `Owner(claim)`, `TabChannel.post(Claimed({ tabId, claim }))`, `Boot(Loaded)`; on `"fenced"` -> **`Boot(Refused)`
     FIRST** -> `Input.StoreLost()` -> `Edge.close()`/`Store.close()`/release/close channel -> `Fenced`; on other refusal
     -> `Store.close()`/release/close channel -> `Boot(Refused)` -> `Disabled`.
   - Before `storeLoadStarted`: `Hidden` / `Claimed({ tabId, claim: c2 })` / `LockLost` abort lock wait /
     `claimProbeAbort` and boot read-only `Second` (`I42`, recording `interveningClaimed` on `Claimed`); `Freeze |
     Pagehide(persisted=true)` aborts wait/probe, releases lock, closes `TabChannel` synchronously, `driver.hold()`,
     issues **zero IDB TX** -> `Frozen(wasOwner: false, ..., pendingBoot: true)`.
   - After `storeLoadStarted`: `Hidden` sets `hiddenDuringLoad = true` (`Visible` clears `hiddenDuringLoad = false`; ok
     -> `Owner` -> sync drain + `Hidden`); `RequestYield` sets `peerRequestedYield = true`; lockless `Claiming` keeps
     replying `ClaimAttempt(tabId, createdAt, true, false)` while async `Store.load()` runs; `LockLost` / foreign
     `Claimed(c2 >= claim)` sets `lockLostDuringLoad` / fences cleanly on `load()` settle (`Edge.close()`,
     `Store.close()`, release lock, close `TabChannel`, **`Boot(SecondSnapshot)`** from `records` else `Boot(Refused)`
     -> **`Input.StoreLost()`** — NEVER booting `"Owner"`! — -> `driver.admit()` -> `Fenced`); `Freeze |
     Pagehide(persisted=true)` releases lock, closes `TabChannel` synchronously (`S26`), calls `driver.hold()`, sets
     `frozenDuringLoad = true`, resets `pendingResumeKind = "None"` (recording `"Pageshow"` / `"Resume"` if wake arrives
     early), and once `load()` lands -> on refusal `Edge.close()`, `Store.close()`, `Boot(Refused)` (+
     `Input.StoreLost()` if `"fenced"`!) + `driver.admit()` -> `Disabled | Fenced`; else if `lockLostDuringLoad ||
     foreignClaim >= claim` -> `Edge.close()`, `Store.close()`, save `pendingBootRecords` in `Frozen(..., fenced: true)`
     (executing wake if `pendingResumeKind`); else -> `Edge.step(Suspend)` FIRST -> `Store.suspend()` -> save
     `pendingBootRecords` in `Frozen(wasOwner: true, ..., pendingBoot: true)` (**NEVER calling `Boot(Loaded)` while
     `driver.hold()` is held!**), then execute `pendingResumeKind` wake cleanly!
2. **`Owner` + Lifecycle Events:**
   - `Hidden` -> set **`focused = false`**, sync drain + `Edge.step(Hidden)`, and evaluate `if (peerRequestedYield)`
     immediately (`Focus`/`Blur` also track `focused` & peer yields).
   - `Pagehide(persisted=false)` -> `markReloading(300)`, sync drain + `Edge.step(Pagehide)`,
     `post(OwnerReleased("closing", { until }))`, close `TabChannel`, `Store.close()` on flush, release -> `Closing`.
   - `Pagehide(persisted=true)` (bfcache) / `Freeze` -> `Edge.step(Suspend)` FIRST (folding uncaptured `Out.flying` into
     `waiting`, cancelling unfired `waitingCaptures`, setting `driver.asked` captures off; `driver.ts` guards
     `edge.canCapture()` BEFORE `Input.Capture` and re-loops before checking `asked`/`yieldPending`!), `Store.suspend()`,
     release lock, `post(OwnerReleased("bfcache" | "freeze"))`, close `TabChannel` synchronously, hold admission via
     `driver.hold()` -> `Frozen(wasOwner: true, claim, fenced: false)`.
   - `RequestYield` (or `Edge` `onQuiet` / `driver` quiet hook when `yieldPending`): if `focused`, set
     `peerRequestedYield = true` & post **`YieldDeclined({ claim })`** immediately; if `!focused` & busy, set
     `yieldPending = true`, `peerRequestedYield = true`, `urgent = true` on `Edge` & `Edge.flushNow()` (`Out(full)` /
     `HeadLanded` / once-backoff retry never stalls 5 s!); once `Quiet && inFlightPersistedWrites === 0` (`world.lanes`
     + `world.displaced`) `&& inFlightSharedDomainWrites === 0 && world.mail.size === 0 && deferredAnswers.length === 0`
     (`SteppingDown(lockGen, storeClosed: false, reclaim: false)`), run **`Input.StepDownSecond()`** synchronously
     FIRST (releasing `persisted(actor)` RAM `Held`/`WaitRecord` claims & queues into `remoteHeldKeys` while preserving
     `persist: false` slots, cancelling active `RepairChain` rebuilds, and gating `ForcedRepair`/`Confirming` to
     `"Owner" | "SingleTab"`) -> `Edge.pauseAndDrain()` -> `Store.close()` (`storeClosed = true`) -> async
     `lock.release` -> post `OwnerReleased("yield")` -> `Second` (resetting `ownerLastTouchSeq` / `ownerEntityTouchSeq`
     / `afterInvalidationEpoch` and checking `reclaim`; any `Freeze | Pagehide(true)` in `SteppingDown` runs
     `Edge.pauseAndDrain()` -> `Inactive`, never `Edge.suspend()`!).
   - Foreign `TabMessage.Claimed({ tabId, claim: c2 })` (`c2 >= claim`, ignoring own `tabId` and `c2 < claim`) /
     `EdgeLost("fenced" | "closed")` / `LockLost` -> **`Fenced` (terminal)**: **`Input.StoreLost()` FIRST** (`Bug 2B`:
     `world.ownership = "Fenced"` before waiters advance & `Bug 2C` prevents post-fence wire sends even on
     already-landed `[t, true]` `Stored`!), then `Edge.close()`, `Store.close()`, release lock, close `TabChannel`.
3. **`Frozen(wasOwner, claim, fenced, scopeEpoch, pendingBoot, pendingBootRecords, pendingPromoteAwait,
   pendingPromoteLoad, ...)` + `Resume | Pageshow | EdgeLost | Pagehide(false)`:**
   - `Pageshow(persisted=true)` -> `wasOwner: true` reloads (`location.reload()` / reboot); `wasOwner: false` (`Second`)
     runs `Store.loadReadOnly()` (checking cancellation; failure -> `Boot(Refused)` or `Input.DisablePersistence()` +
     `driver.admit()` -> `Disabled`) + reopens `TabChannel`: if `pendingBoot` run `Boot(SecondSnapshot)` at disk
     `scopeEpoch`, else check `scopeEpoch !== bootScopeEpoch || scopeClearedPending` -> `Input.ScopeCleared({ claim })`
     and ALWAYS reconcile disk `records` + mark placed answers `Marked("resume")`, preserving `persist: false` state &
     resuming `driver.admit()` -> **`Second` (promoting cleanly if visible & lock free)**.
   - `EdgeLost("fenced")` in `Frozen` -> **calls `Input.StoreLost()` FIRST synchronously** (when already booted; before
     `Edge` settles `Suspended -> Closed`, `Bug 2B` + `Bug 2C`), sets `fenced = true`.
   - `Resume` (`wasOwner: true`): if `verifyingClaim === true`, record `pendingResumeKind = "Resume"` & return early
     (zero concurrent verify races!); boot `pendingBootRecords` cleanly (`Loaded` on `Owner`, `SecondSnapshot` BEFORE
     `Input.StoreLost()` on `Fenced`, NEVER booting `"Owner"` before verifying!) or promote `pendingPromoteLoad` ONLY on
     clean visible verification (`Edge.promote()` -> `Input.Promote({ ..., bootClaim })` -> `post(Claimed)` -> `Owner`),
     and mark placed `Answer`s `Marked("resume")` (`Input.MarkResume()` / on `StoreLost`) across ALL outcomes (`Owner`,
     `Second`, AND `Fenced`!): while `hidden()` (`Host.spec I42`) hold `verifyingClaim = true` across `Store.loadReadOnly()`
     (aborting if `Freeze` sets `verifyInterrupted = "Freeze"`, NEVER calling `driver.admit()` while frozen!): iff
     `!fenced && diskClaim === claim && edge.Idle && inFlight === 0`, `Edge` `pauseAndDrain` -> `Store.close()`, step
     down / reconcile `Second` (`bootClaim`), check `!hidden()` on settle -> promote cleanly if visible; else
     `Input.StoreLost()` -> idempotent `Edge.close()` + `Store.close()` -> `Fenced`. When `!hidden()`, hold
     `verifyingClaim = true` across `ScopeLock.acquire` + `Unavailable` 50 ms probe + `Store.verifyClaim()` (on `Freeze`,
     **immediately release `ScopeLock`**, close `TabChannel`, `driver.hold()`, reset `pendingResumeKind = "None"`; on
     `Hidden` after `verifyClaim()` settled cleanly, release lock + reuse outcome instead of `loadReadOnly` over
     `OpenOwner`; `Visible` clears `verifyInterrupted = "Hidden"`; on `Freeze` settle after `acquire` or `verifyClaim`,
     release lock, run `Input.StoreLost()` first if fenced else preserve `Suspended(Some(claim), true)`!):
     `!fenced && ok` -> `Edge.resume()` + `Boot`/`Promote`/`Input.MarkResume()` + `driver.admit()` -> `Owner`, else
     release lock + `Boot`/`Input.StoreLost()` + idempotent `Edge.close()` + `Store.close()` -> `Fenced`.
   - `Resume` (`wasOwner: false`) -> identical safe `Store.loadReadOnly()` + `pendingBoot` vs `scopeEpoch !==
     bootScopeEpoch -> ScopeCleared({ claim }) + reconcile` path -> `Second` (evaluating promotion when visible).
4. **`Second` + `Visible`/`Hidden`/`Freeze`/`Focus`/LockFree/`Pagehide`/`ScopeCleared`/`ClaimPersistence`:**
   - Wait foreign `"closing"` reload grace (`<= 300 ms`; `Hidden` pauses timer WITHOUT erasing `{ until }`, recomputing
     `Math.max(0, until - now)` on `Visible`) via timer BEFORE calling `ScopeLock.acquire` / `watchFree` (`0 ms` on
     `"yield"` or fresh navigation). Track **`promoteGen`** across `promoting` starts/aborts (`myGen === promoteGen`) so
     rapid `Hidden -> Visible` never launches two concurrent `Store.load()` calls! `Second + (Freeze |
     Pagehide(persisted=true))`: if `!promotingLoadStarted` cancel & call `Store.suspend()` -> `Frozen(wasOwner: false)`;
     if **`promotingLoadStarted`** immediately release `ScopeLock`, close `TabChannel` synchronously, `driver.hold()`,
     transition to **`Frozen(wasOwner: true, pendingPromoteAwait: true, ...)`** (zero frozen `Edge.promote()`, zero
     closed-channel posts, catches early `Resume`!), settling `load()` to `Fenced`/`Disabled` (`driver.admit()`) or
     `Store.suspend()` storing `pendingPromoteLoad` for `Resume`. Keep `bootClaim` immutable after boot/reset, update
     `latestClaim` & sticky `interveningClaimed` on `Claimed({ tabId, claim: c2 })` / `SyncResponse` (checking
     `claimDuringPromote` / `LockLost` when `promotingLoadStarted`!), and adopt `msg.scopeEpoch` on `ScopeCleared({ claim,
     scopeEpoch })`. Once `visible && grace === 0 && !promoting`: focused peer posts `RequestYield`, handles `Busy` by
     re-attaching `watchFree`, or in lockless `Unavailable` environments runs `ClaimAttempt(..., hasInFlightLoad: false,
     promoting: true)` tie-break answering peer probes deterministically so concurrent lockless tabs never mutually
     fence, clears `abortedBy = "None"` if `Visible` returns before `Store.load()` settles, records `peerRequestedYield`
     if `RequestYield` arrives mid-promote, and awaits active `promoting` before `ClaimPersistence` runs
     (`ClaimPersistence({ steal: false })` awaits `OwnerReleased("yield") | YieldDeclined | 200 ms`; `{ steal: true }` acts
     ONLY when `!hidden()`, closing `Store.close()` if `hidden()` arrives right after `Store.load()` so `Second` never
     retains `OpenOwner`!). `Store.load` returns `{ records, claim, priorClaim, scopeEpoch }` (custom stores normalize
     `{ claim: 1, priorClaim: Number.MAX_SAFE_INTEGER, scopeEpoch: 0 }`) -> **`Edge.promote()`** (`Inactive -> Quiet`
     BEFORE `Input.Promote`!) -> `Input.Promote({ records, claim, priorClaim, interveningClaimed, bootClaim })`
     (reconciling `persist: true` incarnations from disk, dropping `ramOnly*` when `priorClaim > bootClaim ||
     interveningClaimed`, resetting `ownerLastTouchSeq` / `ownerEntityTouchSeq` / `afterInvalidationEpoch`, resuming
     pending `ForcedRepair`/`Confirming`, enqueueing placed `Marked("peer") || Marked("resume")` non-`.staleOnChange()`
     answers, `Incarnated -> Ended(Restored)`) -> `Owner`.

## 5. Multi-Tab x EntityStore Cohesive Seam Summary
*(Detailed in @proposal.entity-store-rev3 and unified inside @spec.Host and @spec.EntityStore.)*
1. **`BatchLanded` & `ReadObserved` (`TabChannel`):** `Owner` updates `ownerLastTouchSeq[ek]` and
   `ownerEntityTouchSeq[eid]` via `tx.mintPosition()` on EVERY confirmed write, deletion (including RAM-only
   unversioned `Tombstone`), read (covering `.one`, `.list`, `.derivedFrom`, empty `[]`, `.carries`, & `.gone`/`.denied`),
   and `StoreListen` frame (and resets `ownerLastTouchSeq`, `ownerEntityTouchSeq`, &
   `world.entityStore.answerInvalidationEpoch` across `Promote` / `StepDownSecond` claim transitions!); `Boot` /
   `SecondReadOnly` / `ScopeCleared` / `StepDownSecond` store `bootClaim` inside `world.entityStore` (`Source.Promote`
   carries `bootClaim` explicitly). `Owner` broadcasts claim-scoped `SavedEntityField`s (`{ value | absent }`, required
   `Tombstone.version` — versionless stay RAM-only) and `SavedAnswer`s plus actor snapshots via `BatchLanded`; `Second`
   suppresses background `RepairHeap` while an `Owner` exists, snapshots `{ ownerClaim, afterBatchSeq,
   afterInvalidationEpoch }` from its `TabChannel` cursor at `Ask` start, and broadcasts clean network reads via
   `ReadObserved` (`Owner` verifies `msg.ownerClaim === currentClaim`, `ownerEntityTouchSeq[eid] <= afterBatchSeq`
   unconditionally across ALL `.list`/`.derivedFrom` and `.carries`/`.one.where` dependencies — whether
   `parts`/`.carries` is empty OR non-empty! — plus `ownerLastTouchSeq[ek] <= afterBatchSeq` across all parts +
   `.carries` + exact `.byKey` PK, and `afterInvalidationEpoch === (world.entityStore.answerInvalidationEpoch.get(aid)
   ?? 0)`, applying with `isPeerObserved: true` so peer reads never satisfy `Owner`
   `Confirming`/`ForcedRepair`/`UnechoedWrite`), and tracks `ramOnly*` across `Promote`.
2. **`AnswerInvalidated` & No N-Tab Repair Storm:** `Owner` shares invalidations; **all `Second` tabs (both visible and
   hidden)** set `staleAfter = Marked("peer")` on affected answers while suppressing `RepairHeap` until `Owner`
   clears/promotes (`StepDownSecond` releases `persisted(actor)` RAM `Held`/`WaitRecord` claims & queues into
   `remoteHeldKeys` cleanly while keeping `persist: false` slots, cancels active `RepairChain` rebuilds, clears
   persisted-actor `Held` `ForcedRepair`s, and gates remaining `Confirming` / `persist: false` repairs cleanly to
   `"Owner" | "SingleTab"`).
3. **`WorkAdvisory`:** `Owner` broadcasts full-replacement `heldKeys` on `Held`/`Overdue` claims; `Second` surfaces
   `uncertain: true` without stealing `AttemptId`s or launching duplicate `ForcedRepair`s.
4. **Promote & Fenced Cleanup:** `Edge.promote()` transitions `Inactive -> Quiet` BEFORE `Input.Promote`, which replaces
   peer advisories with IDB-restored `Held` claims using fixed `carrierOf(ek)` (Bug 5C + `Adopt` `restoredHeld`),
   reconciles `ramOnly*` when `priorClaim <= bootClaim`, enqueues placed non-`.staleOnChange()` answers currently
   `Marked("peer") || Marked("resume")` into `RepairHeap`, and reconciles `persist: true` incarnations; `Fenced` stops
   `Acknowledging` calls cleanly, keeps `Held` retries honest (`Bug 2C`), and marks placed answers stale honestly.

## 6. Real-World Use Cases & Explicit Out-of-Scope Boundaries

| Scenario                                     | Multi-Tab Behavior & Pattern                                                                                                                                                                                                                                                         | Out-of-Scope / Refused & Escape Hatch                                                                                                                                                                                                                                   |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Checkout / Money**                         | Active tab claims `Owner`; `Second` declines shared `Domain` & `persist: true` commits `NotSent { NoPersistence }`, while `usePersistenceStatus()` lets user switch writes explicitly via `claimPersistence()`.                                                                      | **Refused:** Silent background downgrade of `/pay` or checkout writes in `Second` (loses idempotent recovery on reload). **Pattern:** Surface `SyncBanner` + `useClaimPersistence()`.                                                                                   |
| **Collaborative / Doc Draft Editor**         | Discrete `guarded` metadata/document saves synchronize via `TabChannel` + `Owner` IDB persistence; local tab-only `persist: false` actors keep independent UI/cursor state in `Second`.                                                                                              | **Out of scope:** Multi-writer keystroke character CRDT / OT over IDB or `persist: "tab"` (`sessionStorage`). **Pattern:** Run CRDT (e.g. Yjs over `BroadcastChannel`+IDB or `SharedWorker` on desktop) outside Flow and save committed document revisions via `Owner`. |
| **Chat Uploads & Outbox**                    | Active tab runs `persist: true` ordered send queue (`serialize`); binary uploads run as `persist: false` work or external upload tasks producing an `attachmentId` (note @spec.Host.R22: persisted outbox cannot bind `persist: false` upload actors via context).                   | **Out of scope:** Cross-tab shared upload binary streams in `TabChannel` or queueing multi-MB files inside `Work` records. **Pattern:** Prompt takeover (`claimPersistence`) before enqueuing chat outbox writes in `Second`.                                           |
| **Auth / Logout / Account Switch**           | Key `Runtime` `scope` per account (`scope: "user:" + uid`); `ScopeCleared` purges `Owner` + `Second` caches (plus `scopeEpoch` clear-then-recreate check on `Frozen` `Second` `Pageshow`/`Resume`); missing `scope` with `persistence` is refused at setup (@spec.Host.R24).         | **Refused:** Swapping `scope` or sharing IDB locks across logged-in identities in one live `Runtime`. **Pattern:** Build an external `Runtime` (`<FlowProvider runtime={rt}>`) so logout can call `rt.dispose({ forget: true })` and boot a fresh `scope` (`Runtime`).  |
| **Safari bfcache / Chrome Freeze / WebView** | `Edge.suspend()` + `Store.suspend()` runs before `pagehide(persisted=true)` (including `Second`) with zero IDB writes; `wasOwner` reloads on Safari `pageshow(persisted)`; Chrome hidden `Resume` uses `pauseAndDrain` (`Second`) or `Fenced`; lockless WebView uses `ClaimAttempt`. | **Refused:** In-place resume of an `Owner` across Safari `bfcache` without reload (Safari hangs `12/12` on suspended IDB reads). **Pattern:** Persist workflow draft state so reload restores seamlessly.                                                               |
| **3+ Concurrent Tabs & Offline Reconnect**   | Multiple `Second` tabs open `Cmd+Click` silently without stealing `ScopeLock`, mark `Marked("peer")` while suppressing `RepairHeap`, honor `RELOAD_GRACE_MS`, and yield cleanly on focus (`claimPersistence({ steal: true })` available when urgent).                                | **Refused:** Auto-repromoting a terminally `Fenced` (`"OwnershipLost"`) ex-owner without reload, or silent offline auto-commit on stale disconnected sessions. **Pattern:** Prompt reload on `"OwnershipLost"` and use explicit online retry / user confirmation.       |
