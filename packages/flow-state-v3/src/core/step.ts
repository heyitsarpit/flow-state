import { Option } from "effect";
import { Act } from "./evidence-of.ts";
import { Input, Stored } from "./input.ts";
import { makeAnswers } from "./answers.ts";
import { makeDisposal } from "./disposal.ts";
import { makeIncarnations } from "./incarnations.ts";
import { awaits } from "./lane-phases.ts";
import { makeLanes } from "./lanes.ts";
import { makeEntries } from "./entries.ts";
import { makeEntityStore } from "./entity-store.ts";
import { makeReleases } from "./releases.ts";
import { makeStreams } from "./streams.ts";
import { makeLedger } from "./ledger.ts";
import { makePersistence } from "./persist.ts";
import { makeServe } from "./serve.ts";
import { makeHydrateMerge } from "./hydrate-merge.ts";
import { type Env, type Machines, makeTx } from "./tx.ts";
import { admit, Life, Verdict } from "./life.ts";
import {
  type ActorId,
  actorKey,
  byStart,
  type Lane,
  type LaneId,
  Mail,
  Phase,
  type World,
} from "./world.ts";
import { Alarm, byDeadline } from "./alarms.ts";
import { Change } from "./change.ts";
import { scheduleOrder } from "./schedule-plan.ts";

export { CallResult, Input, Stored } from "./input.ts";

export type { Env, Machines } from "./tx.ts";

/**
 * The live actors whose context slots are bound to `provider`.
 */
export const dependentsOf = (world: World, provider: ActorId) =>
  [...(world.consumersOf.get(actorKey(provider)) ?? [])]
    .flatMap((key) => Option.toArray(Option.fromUndefinedOr(world.incarnations.get(key))))
    .toSorted(byStart)
    .map((i) => i.actor);

/**
 * Whether a world still holds admitted mail its step did not serve: its drain yielded,
 * so the host owes it a Serve step without new input.
 */
export const owesServe = (world: World) =>
  world.mail.size > 0 && Verdict.$is("Run")(admit(world.life, Input.Serve()));

/**
 * A world whose step failed with a defect: its life is Stopped, so no input runs again. The world's
 * maps are as the failed step left them, read only by inspection.
 */
// RETURN_TYPE: the World contract, whose life widens to every Life.
export const stopped = (world: World): World => ({ ...world, life: Life.Stopped() });

/**
 * One step of the Runtime: applies one input, then serves every
 * admitted mail item as a turn, and returns the next world with its commands and evidence.
 *
 * **Details**
 *
 * Pure and synchronous: time and the session seed come from `env`, ids from the world's counter.
 * An input runs only when `admit` says so for the Runtime's life; any other changes nothing.
 */
export const step = (machines: Machines, world0: World, input: Input, env: Env) => {
  const tx = makeTx(machines, world0, env);

  if (!Verdict.$is("Run")(admit(world0.life, input))) return tx.out();

  const persistence = makePersistence(tx);

  // A capture only reads the World: it serves no mail and starts nothing.
  if (Input.$is("Capture")(input)) {
    persistence.capture(input.tickets, input.again);

    return tx.out();
  }

  const ledger = makeLedger(tx, persistence);

  const store = makeEntityStore(
    tx,
    persistence,
    (lane) => lanes.recordFree(lane),
    (lane) => lanes.yieldHeld(lane),
    (entry) => entries.invalidateEntry(entry),
    (entry) => entries.markStale(entry),
    (entry, value) => entries.writePage(entry, value),
  );

  const entries = makeEntries(tx, ledger, persistence, store);

  const releases = makeReleases(
    tx,
    (key) => tx.world().holders.get(key) ?? new Map(),
    (h) =>
      Option.fromUndefinedOr(
        [...tx.world().incarnations.values()].find((i) => i.id === h.life)?.actor,
      ),
  );

  // Bookmark moves go through the one applier, defined below and only called once a step runs.
  const streams = makeStreams(
    tx,
    releases,
    (incarnation, change) => {
      incarnations.apply(Option.some(incarnation), change);
    },
    { frame: store.listenFrame, gap: store.listenGap },
  );

  const lanes = makeLanes(tx, persistence, ledger, entries, streams, store);
  const answers = makeAnswers(tx, lanes, entries, store);
  const incarnations = makeIncarnations(tx, persistence, ledger, lanes, entries, streams, store);
  const serve = makeServe(tx, lanes, incarnations, ledger);

  const disposal = makeDisposal(
    tx,
    persistence,
    lanes,
    ledger,
    incarnations.apply,
    entries,
    streams,
  );

  const merge = makeHydrateMerge(tx, {
    insert: incarnations.insert,
    activate: incarnations.activate,
    landed: entries.landed,
  });

  const { incarnationOf, enqueue } = tx;
  const { end } = incarnations;
  const { boundPassed } = disposal;

  // The alarms due by now, once each, by deadline, kind and each kind's own order: a schedule's
  // firing is queued as mail, the other kinds act at once.
  const tick = () => {
    const due = tx.takeDue().toSorted(byDeadline(scheduleOrder(tx.world(), machines)));

    for (const { alarm } of due)
      Alarm.$match(alarm, {
        Bound: () => boundPassed(),
        Silent: ({ ticket }) => {
          const waiting = tx.laneWaiting(ticket);

          if (Option.isSome(waiting)) {
            const [, lane] = waiting.value;

            if (awaits(lane, ticket))
              tx.act(Act.Silent({ operation: lane.operation, attempt: lane.head.id }));
          }
        },
        Release: ({ call }) => {
          for (const actor of entries.releaseDue(call))
            incarnations.apply(Option.fromUndefinedOr(incarnationOf(actor)), Change.Shown());
        },
        Collect: ({ entry }) => entries.collectDue(entry),
        CollectEntity: ({ record }) => store.collectDue(record),
        Grace: ({ actor, incarnation }) => {
          if (incarnationOf(actor)?.id === incarnation) end(actor);
        },
        ProviderGrace: () => disposal.disposeRuntime(),
        StreamIdle: (s) => streams.alarmDue(s, serve.deliverStreamTurn),
        StreamReconnect: (s) => streams.alarmDue(s, serve.deliverStreamTurn),
        Schedule: (s) =>
          enqueue(
            Mail.Firing({
              actor: s.actor,
              incarnation: s.incarnation,
              scope: s.scope,
              schedule: s.schedule,
              track: s.track,
              arming: s.arming,
            }),
          ),
      });
  };

  // A restored head held with claims is told to the entity store, as each install restores it.
  const restoredHeld = (restored: ReadonlyArray<readonly [LaneId, Lane]>) => {
    for (const [id, lane] of restored)
      if (Phase.$is("Held")(lane.head.phase) && lane.head.claims.length > 0)
        store.restoredHeld(id, lane.actor, lane.operation, lane.head);
  };

  const open = Life.$is("Open")(world0.life);
  const { setLife } = tx;

  Input.$match(input, {
    Start: () => setLife(Life.Booting()),
    Boot: ({ stored, inactive, hydrations }) => {
      setLife(Life.Open());
      // A store that failed to load is never written, nor is one another open holds: the Runtime
      // runs without persistence and says why once.
      Stored.$match(stored, {
        Loaded: ({ records }) => {
          store.installSaved(records);
          restoredHeld(incarnations.boot(records, inactive));
        },
        Refused: () => {
          tx.noPersistence();
          tx.act(Act.Reported({ code: "StorageFailure", record: Option.none(), reason: "load" }));
        },
        Second: () => {
          tx.noPersistence();
          tx.act(
            Act.Reported({ code: "SecondTabNoPersistence", record: Option.none(), reason: "load" }),
          );
        },
      });

      for (const hydration of hydrations) merge.apply(hydration, inactive);

      const provider = tx.world().provider;

      if (provider.uses === 0 && Option.isSome(provider.dueAt))
        tx.setAlarm(Alarm.ProviderGrace(), provider.dueAt.value);
    },
    BootFailed: () => {
      tx.clearAlarm(Alarm.ProviderGrace());
      tx.setProvider({ uses: 0, dueAt: Option.none() });
      setLife(Life.Failed());
    },
    // Reported only: the boot waits on its load, since nothing bounds a wait on storage.
    LoadSilent: () =>
      tx.act(Act.Reported({ code: "StorageSilent", record: Option.none(), reason: "load" })),
    Adopt: ({ machines: adopted, inactive, refused }) => {
      restoredHeld(incarnations.adopt(new Set(adopted.map((compiled) => compiled.id)), inactive));
      merge.adopt(inactive, refused);
    },
    Hydrate: ({ hydration, inactive }) => merge.apply(hydration, inactive),
    Ensure: ({ actor, use, start, wiring }) => incarnations.ensure(actor, use, start, wiring),
    Create: ({ actor, input: given, props, use }) => incarnations.create(actor, given, props, use),
    Props: ({ actor, patch }) => incarnations.setProps(actor, patch),
    ProviderAcquire: () => {
      tx.setProvider({ uses: tx.world().provider.uses + 1, dueAt: Option.none() });
      tx.clearAlarm(Alarm.ProviderGrace());
    },
    ProviderRelease: ({ graceMs }) => {
      const { uses, dueAt } = tx.world().provider;
      const next = Math.max(0, uses - 1);

      if (uses > 0 && next === 0) {
        const deadline = tx.env.now + graceMs;
        tx.setProvider({ uses: 0, dueAt: Option.some(deadline) });

        if (Life.$is("Open")(tx.world().life)) tx.setAlarm(Alarm.ProviderGrace(), deadline);
      } else {
        tx.setProvider({ uses: next, dueAt: next === 0 ? dueAt : Option.none() });
      }
    },
    Serve: () => undefined,
    Release: ({ actor, use }) => incarnations.release(actor, use),
    Hold: ({ payload }) => incarnations.hold(payload),
    Unhold: ({ payload }) => incarnations.unhold(payload),
    Send: ({ actor, tag, payload }) => incarnations.deliver(actor, { tag, payload }, Option.none()),
    Settled: ({ call, result }) => {
      if (!streams.settled(call, result, open, serve.deliverStreamTurn))
        answers.settled(call, result, open);
    },
    Progress: ({ call, value }) => lanes.progressed(call, value),
    Tick: () => tick(),
    Stored: ({ ticket }) => {
      answers.stored(ticket);
      disposal.answered(ticket, true);
    },
    Refused: ({ ticket }) => {
      answers.storeRefused(ticket);
      disposal.answered(ticket, false);
    },
    Capture: () => undefined,
    // The store refused the edge for good: the Runtime runs on without persistence.
    StoreLost: () => tx.noPersistence(),
    DisposeRuntime: () => disposal.disposeRuntime(),
    DisposeActor: ({ actor }) => incarnations.dispose(actor, false),
    Forget: ({ actor }) => incarnations.dispose(actor, true),
    Run: () => undefined,
    CleanupFailed: ({ ending }) => tx.act(Act.CleanupFailed({ ending })),
    StreamBatch: (batch) => streams.stepStreamBatch(batch, serve.deliverStreamTurn),
    StreamEnded: (ended) => streams.streamEnded(ended, open, serve.deliverStreamTurn),
    OpenStoreListen: (req) => streams.openStoreListen(req),
    CloseStoreListen: ({ listenerId }) => streams.closeStoreListen(listenerId),
    ConnectionRestored: () => streams.connectionRestored(),
    PageResumed: ({ calls }) => streams.pageResumed(calls),
  });

  Life.$match(tx.world().life, {
    Open: () => {
      // The yield check runs once the step's inputs and turns have, and again after each yield.
      do {
        serve.recheckLanes();
        serve.drain();
      } while (store.yieldCheck());

      // A chain is counted while mail may still follow it; once every mailbox is empty none can.
      if (tx.world().mail.size === 0 && tx.world().chains.size > 0) tx.replace("chains", new Map());
      incarnations.graces();
      persistence.close();
    },
    Disposing: () => {
      disposal.write(open);
      disposal.disposalEnds();
    },
    Inert: () => undefined,
    Booting: () => undefined,
    Failed: () => undefined,
    Disposed: () => undefined,
    Stopped: () => undefined,
  });

  // An entry that lost its last hold in the step is judged at its end, before the wake: it may set
  // a Collect alarm.
  entries.stepEnds();
  store.stepEnds(world0);

  // The step's last row: the host's one wake, when the earliest alarm changed.
  tx.wake();

  return tx.out();
};
