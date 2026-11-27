import { asItIs, makeFreezer } from "../core/frozen.ts";
import { Cause, Clock, Context, Deferred, Duration, Effect, Exit, Option, Result } from "effect";
import { admitted } from "../core/intake.ts";
import { RuntimeDefaults, TIMER_LIMIT_MS } from "../core/defaults.ts";
import { makeScheduleSteps } from "./owners/schedule-steps.ts";
import { Operation, operationOf } from "../core/compiled.ts";
import { storeStreamOperationOf } from "../compiled-parts.ts";
import { defect } from "../core/defect.ts";
import type { Values } from "../core/compiled.ts";
import { type CleanupOf, Evidence } from "../core/evidence.ts";
import { admit, endedBy, isDisposed, isStopped, Verdict } from "../core/life.ts";
import {
  CallResult,
  type Env,
  Input,
  type Machines,
  owesServe,
  step,
  stopped,
} from "../core/step.ts";
import { Touched } from "../core/tx.ts";
import { joinScopes, type Scopes } from "../core/scopes.ts";
import { type CallId, Command, emptyWorld, type StreamTarget, type World } from "../core/world.ts";
import { flowError, lifeRejection, raise } from "../error.ts";
import { OutcomeFailure, OutcomeUnknown, tagOf } from "../flow.ts";
import { makeEdge } from "./edge.ts";
import { defectCause, Ending, judge, type Owner, sleepUntil } from "./owners/owners.ts";
import { workOfCall } from "../core/call-work.ts";
import { ConnectionRestored, Host, type Platform } from "./host.ts";
import { streamCatchUpEffect, streamPullEffect, type StoreListenerCallbacks } from "./streams.ts";
import { type Publication, unpublished } from "./publication.ts";
import type { Store } from "./store.ts";

/**
 * An Effect whose services the Runtime provides: a call's, its contract's services erased, or a
 * `runPromise` Effect's, the app's.
 */
export const provided = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  // SAFETY: the boot provides every service the machines' contracts list, which is every `R` a caller names.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- services are erased in Compiled and the Runtime, and provided by the Runtime's fibers
  effect as Effect.Effect<A, E>;

/**
 * How a call ended, as the core hears it: Flow's own marks, then a plain error as a failure; an
 * interrupted call is Interrupted, its cleanup's failure being its Owner's. A write's
 * `Cause.TimeoutError` is unknown, since a write that timed out may still have happened; a read's
 * is a failure like any other.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a call's value and error are the contract's own.
const resultOf = (kind: "read" | "write") => (ending: Ending<unknown>) =>
  Ending.$match(ending, {
    Done: ({ value }) => CallResult.Success({ value }),
    Died: (died) => CallResult.Defect({ cause: defectCause(died) }),
    Interrupted: () => CallResult.Interrupted(),
    Failed: ({ error }) => {
      if (error instanceof OutcomeUnknown)
        return CallResult.Unknown({ reason: tagOf(error.error), error: error.error });

      if (error instanceof OutcomeFailure)
        return CallResult.Failure({ reason: tagOf(error.error), error: error.error });

      if (kind === "write" && Cause.isTimeoutError(error))
        return CallResult.Unknown({ reason: "TimeoutError", error });

      return CallResult.Failure({ reason: tagOf(error), error });
    },
  });

/**
 * The one impure loop: it owns the world, runs each step, and performs the step's commands with
 * Effect: calls and timers as keyed tasks of an Owner, writes through the persistence edge.
 *
 * **Details**
 *
 * Inputs that arrive while a step's commands run are queued and run in order after it; the step
 * runs or drops each as the core's `admit` says. `offer` throws the error a rejected public call
 * names. `ended` completes when the core's life reads Disposed (the core waits for calls on the
 * wire and its own writes, within its bound), or fails with the defect that stopped it.
 * Every task runs in the Runtime's work: calls, timers and store writes, since a read belongs to its
 * entry and a write to its lane, both of which outlive any actor. Each failed cleanup is an Issue
 * as it is judged; the Runtime's close reports it.
 */
export const makeDriver = (options: {
  readonly machines: Machines;
  readonly platform: Platform;
  readonly work: Owner;
  readonly persistence: boolean;
  readonly store: () => Store["Service"];
  readonly captureMs: number;
  readonly sink: (evidence: ReadonlyArray<Evidence>) => void;
  readonly admit: (evidence: ReadonlyArray<Evidence>) => void;
  readonly publication: Publication;
  readonly onPagehide: () => void;
  readonly onPageshow: () => void;
}) => {
  const { machines } = options;
  const clock = Context.get(options.platform, Clock.Clock);
  const host = Context.get(options.platform, Host);
  let world: World = emptyWorld(options.persistence);
  // The actors the steps touched, and the scopes each actor's changes touched, since the test
  // tooling last took them; none for every actor, which it stays until the first take.
  let touched = Option.none<{ actors: Set<string>; scopes: Map<string, Scopes> }>();
  const inbox: Array<Input> = [];
  let running = false;

  // The turns since the last publication: what the next slice that leaves no mail owed publishes.
  // Never saved.
  const pending = unpublished();
  const { publication } = options;

  // The captures the edge asked for while mail was owed: each runs at the next slice end that owes
  // none, after its publication, so the store is never given a world the screen was not.
  const asked: Array<Input> = [];

  const disposed = Deferred.makeUnsafe<void>();

  const { work } = options;

  const edge = makeEdge(options.platform, work, {
    captureMs: options.captureMs,
    store: options.store,
    capture: (tickets, again, now) => {
      // A hide cannot wait for a later task: the owed mail is served first, in this call.
      if (now && !running)
        while (world.mail.size > 0 && Verdict.$is("Run")(admit(world.life, Input.Serve())))
          input(Input.Serve());

      input(Input.Capture({ tickets, again }));
    },
    answered: (ticket, landed) =>
      input(landed ? Input.Stored({ ticket }) : Input.Refused({ ticket })),
    lost: () => input(Input.StoreLost()),
    onPagehide: options.onPagehide,
    onPageshow: options.onPageshow,
  });

  // A command names only operations its Compiled holds: a call that never settles would hang its
  // lane.
  const operationAt = (machine: string, operation: string) =>
    Option.getOrElse(operationOf(machines, machine, operation), () =>
      defect(`no operation ${machine}.${operation}`),
    );

  // The work each call's task runs for, by its task key, named when the call starts: a write's
  // lane, or a read's first holder; a failed cleanup's issue names it.
  const workOfTask = new Map<string, CleanupOf>();
  const activeCalls = new Map<string, CallId>();
  const streamCallIds = new Set<CallId>();
  const pagehideStreamCalls = new Set<CallId>();
  const pagehideCalls = new Map<CallId, Option.Option<CallResult>>();
  const pagehidePendingCleanups = new Set<string>();
  const pendingStreamAcks: Array<Deferred.Deferred<void>> = [];
  const storeListeners = new Map<string, StoreListenerCallbacks>();
  let onlineSubscribed = false;
  const isOpenLife = () => Verdict.$is("Run")(admit(world.life, Input.Run()));

  const resolveStreamAcks = () => {
    for (const ack of pendingStreamAcks.splice(0)) Deferred.doneUnsafe(ack, Exit.void);
  };

  const drainPagehideCalls = (clearCancelling: boolean) => {
    if (clearCancelling) {
      pagehidePendingCleanups.clear();
      pagehideStreamCalls.clear();
    }

    for (const [id, result] of Array.from(pagehideCalls))
      if (Option.isSome(result)) {
        if (pagehideCalls.delete(id)) input(Input.Settled({ call: id, result: result.value }));
      } else if (clearCancelling) pagehideCalls.delete(id);
  };

  const call = (
    kind: "read" | "write",
    owner: Owner,
    id: CallId,
    // FLOW_STATE_ALLOW_UNKNOWN: a call's value, error and services are the contract's own.
    effect: () => Effect.Effect<unknown, unknown, unknown>,
  ) => {
    const key = `call/${id}`;
    activeCalls.set(key, id);

    const work = workOfCall(world, id);

    if (Option.isSome(work)) workOfTask.set(key, work.value);

    // A task's failed cleanup is judged before its ending, so its work is named until then.
    owner.fork(key, provided(Effect.suspend(effect)), (ending) => {
      activeCalls.delete(key);
      workOfTask.delete(key);
      pagehidePendingCleanups.delete(key);
      streamCallIds.delete(id);
      const result = resultOf(kind)(ending);
      const ph = pagehideCalls.get(id);

      if (ph === undefined) {
        input(Input.Settled({ call: id, result }));

        return;
      }

      if (!isOpenLife()) {
        if (pagehideCalls.delete(id)) input(Input.Settled({ call: id, result }));

        return;
      }

      pagehideCalls.set(id, Option.some(result));
    });
  };

  // A task that only wakes the core when it runs to its end: a sleep or a yield.
  // FLOW_STATE_ALLOW_UNKNOWN: whatever the task returns, which only its end matters.
  const onDone = (then: () => void) => (ending: Ending<unknown>) => {
    if (Ending.$is("Done")(ending)) then();
  };

  const streamOperationAt = (
    machine: Option.Option<string>,
    store: Option.Option<string>,
    operation: string,
  ) => {
    if (Option.isSome(machine))
      return Operation.$match(operationAt(machine.value, operation), {
        Stream: (op) => op,
        Write: () => defect(`${machine.value}.${operation} is not a stream`),
        Read: () => defect(`${machine.value}.${operation} is not a stream`),
      });

    if (Option.isSome(store))
      return (
        world.storeOperations.get(store.value) ??
        defect(`no store listener ${store.value} for ${operation}`)
      );

    return defect(`stream command ${operation} has neither machine nor store target`);
  };

  const perform = (command: Command) =>
    Command.$match(command, {
      Invoke: ({ call: id, machine, operation, input: given, attempt }) =>
        Operation.$match(operationAt(machine, operation), {
          Write: (op) =>
            call("write", work, id, () =>
              op.call.run(given, {
                attempt: { ...attempt, operation, input: given },
                progress: (value) => input(Input.Progress({ call: id, value })),
              }),
            ),
          Read: () => defect(`${machine}.${operation} is not a write`),
          Stream: () => defect(`${machine}.${operation} is not a write`),
        }),
      Lookup: ({ call: id, machine, operation, input: given }) =>
        Operation.$match(operationAt(machine, operation), {
          Read: (op) => call("read", work, id, () => op.call.run(given)),
          Write: () => defect(`${machine}.${operation} is not a read`),
          Stream: () => defect(`${machine}.${operation} is not a read`),
        }),
      Interrupt: ({ call }) => {
        const ph = pagehideCalls.get(call);

        if (ph === undefined) {
          work.cancel(`call/${call}`);

          return;
        }

        if (pagehideCalls.delete(call) && Option.isSome(ph))
          input(Input.Settled({ call, result: ph.value }));
        else work.cancel(`call/${call}`);
      },
      // The one wake replaces the last: a deadline past the host timer's limit would fire at once,
      // and the core never sets one.
      Wake: ({ at }) =>
        at - clock.currentTimeMillisUnsafe() > TIMER_LIMIT_MS
          ? defect(`a wake at ${String(at)} is past the host timer's limit`)
          : work.fork(
              "alarm",
              sleepUntil(clock, at),
              onDone(() => input(Input.Tick())),
            ),
      Sleep: () => work.cancel("alarm"),
      Persist: ({ due, refused }) => edge.accept(due, refused),
      Write: ({ writes, marks, tickets, refused }) => edge.write(writes, marks, tickets, refused),
      OpenStream: ({
        session,
        generation,
        call: id,
        attempt,
        machine,
        store,
        operation,
        input: given,
        from,
      }) => {
        const op = streamOperationAt(machine, store, operation);
        streamCallIds.add(id);
        call("read", work, id, () =>
          streamPullEffect(
            op,
            given,
            from,
            attempt,
            (items, ack) => input(Input.StreamBatch({ session, generation, call: id, items, ack })),
            (exit) => {
              const { ending } = judge(exit);

              if (Ending.$is("Interrupted")(ending)) return false;
              input(
                Input.StreamEnded({
                  session,
                  generation,
                  call: id,
                  result: resultOf("read")(ending),
                }),
              );

              return true;
            },
          ),
        );
      },
      RunCatchUp: ({ call: id, machine, store, operation, input: given, from, next }) => {
        const op = streamOperationAt(machine, store, operation);
        streamCallIds.add(id);
        call("read", work, id, () => streamCatchUpEffect(op, given, from, next));
      },
      AckStreamPull: ({ ack }) => {
        pendingStreamAcks.push(ack);
      },
      DeliverStoreBatch: ({ listenerId, items }) => {
        storeListeners.get(listenerId)?.onBatch(items);
      },
      NotifyStoreGap: ({ listenerId, reason }) => {
        storeListeners.get(listenerId)?.onGap(reason);
      },
    });

  // One freezer for the Runtime's life, so a part it froze once is never walked again.
  const admitValue = host.freezeValues ? makeFreezer() : asItIs;

  // One stepper for the Runtime's life: each Effect Schedule series keeps its step function.
  const stepSchedule = makeScheduleSteps();

  // A defect in a step leaves its world half written, so the Runtime's life ends Stopped at the
  // first one: no input runs again, the defect is the Runtime's failure, which ready and dispose
  // report, and the host's close, waiting on `ended`, closes its Scope.
  // FLOW_STATE_ALLOW_UNKNOWN: a defect is whatever the step threw.
  const stop = (defect: unknown) => {
    world = stopped(world);
    touched = Option.none();
    inbox.length = 0;
    asked.length = 0;
    resolveStreamAcks();
    storeListeners.clear();
    Result.try(() => publication.final(Option.none(), world.life));
    Deferred.doneUnsafe(disposed, Exit.die(defect));
  };

  const budgetMs = Duration.toMillis(RuntimeDefaults.slowWorkBudget);

  // Dev only: a step slower than the budget, as SlowWork evidence; a host with no work clock
  // times nothing.
  const slowWork = (next: Input, started: Option.Option<number>) =>
    Option.filter(
      Option.zipWith(host.workClock, started, (now, at) => now() - at),
      (ms) => ms > budgetMs,
    ).pipe(
      Option.map((ms) =>
        Evidence.SlowWork({
          work: Input.$is("Capture")(next) ? "capture" : "turn",
          input: next._tag,
          ms,
          budgetMs,
        }),
      ),
    );

  // A step's touched actors, emits and finished actors wait for the publication that shows them.
  const owe = (stepped: Touched, evidence: ReadonlyArray<Evidence>) => {
    Touched.$match(stepped, {
      All: () => {
        pending.all = true;
      },
      Some: ({ actors }) => {
        for (const key of actors) pending.touched.add(key);
      },
    });
    pending.emitted.push(...evidence.filter(Evidence.$is("Emitted")));
    pending.finished.push(...evidence.filter(Evidence.$is("Finished")).map((e) => e.actor));
  };

  // Records a step's touched actors and scopes for the test tooling since its last take.
  const recordTouched = (stepped: Touched) =>
    Touched.$match(stepped, {
      All: () => {
        touched = Option.none();
      },
      Some: ({ actors, scopes }) => {
        if (Option.isNone(touched)) return;

        const since = touched.value;

        for (const key of actors) since.actors.add(key);

        for (const [key, s] of scopes) {
          const was = since.scopes.get(key);

          since.scopes.set(key, was === undefined ? s : joinScopes(was, s));
        }
      },
    });

  // A slice that ends with mail owed publishes and captures nothing; its mail is served by a later
  // slice, after a yield to the host's tasks. One that owes none publishes, then runs the captures
  // asked meanwhile; an ended Runtime's last publication is final. Emits are delivered only while
  // the Runtime is Open: once it leaves Open its turns were never shown.
  const sliceEnd = () => {
    if (world.mail.size > 0) {
      if (owesServe(world))
        work.fork(
          "serve",
          Effect.yieldNow,
          onDone(() => input(Input.Serve())),
        );

      return;
    }

    if (isDisposed(world.life)) {
      pending.emitted.length = 0;
      pending.finished.length = 0;
      resolveStreamAcks();

      return publication.final(Option.some(world), world.life);
    }

    publication.publish(world, pending, Verdict.$is("Run")(admit(world.life, Input.Run())));
    pending.all = false;
    pending.touched.clear();
    pending.emitted.length = 0;
    pending.finished.length = 0;
    resolveStreamAcks();
    inbox.push(...asked.splice(0));
  };

  // A capture reads a world with no mail: one asked while mail is owed waits for the slice end.
  const waits = (next: Input) => {
    const owed = Input.$is("Capture")(next) && world.mail.size > 0;

    if (owed) asked.push(next);

    return owed;
  };

  // Runs one input through the pure step and admit hook, stopping the Runtime on defect or fault.
  const stepAndAdmit = (current: Input) => {
    const stepped = Result.try({
      try: () => {
        const started = Option.map(host.workClock, (now) => now());

        const env: Env = {
          now: clock.currentTimeMillisUnsafe(),
          seed: host.sessionSeed,
          admit: admitValue,
          step: stepSchedule,
        };

        return { out: step(machines, world, current, env), started };
      },
      catch: (defect) => defect,
    });

    if (Result.isFailure(stepped)) {
      stop(stepped.failure);

      return { halted: true as const, fault: Option.none() };
    }

    const { out, started } = stepped.success;

    const admitted = Result.try({
      try: () => {
        const evidence = Option.match(slowWork(current, started), {
          onNone: () => out.evidence,
          onSome: (slow) => [...out.evidence, slow],
        });

        options.admit(evidence);

        return evidence;
      },
      catch: (fault) => fault,
    });

    if (Result.isFailure(admitted)) {
      stop(admitted.failure);

      return { halted: true as const, fault: Option.some({ fault: admitted.failure }) };
    }

    return { halted: false as const, out, evidence: admitted.success };
  };

  const closePagehideCallsIfLeavingOpen = (wasOpen: boolean) => {
    if (wasOpen && !isOpenLife() && !isStopped(world.life)) drainPagehideCalls(true);
  };

  // Runs each queued input's step in order until the inbox is empty or a turn stops the Runtime.
  const drainInbox = () => {
    for (let next = inbox.shift(); next !== undefined; next = inbox.shift()) {
      if (waits(next)) continue;

      const evaluated = stepAndAdmit(next);

      if (evaluated.halted) return evaluated.fault;

      const { out, evidence } = evaluated;
      const wasOpen = isOpenLife();
      world = out.world;
      recordTouched(out.touched);

      if (evidence.length > 0) options.sink(evidence);
      owe(out.touched, evidence);

      const performed = Result.try({
        try: () => {
          for (const command of out.commands) perform(command);
        },
        catch: (defect) => defect,
      });

      if (Result.isFailure(performed)) {
        stop(performed.failure);

        return Option.none();
      }

      sliceEnd();
      closePagehideCallsIfLeavingOpen(wasOpen);

      if (isDisposed(world.life)) Deferred.doneUnsafe(disposed, Exit.void);
    }

    return Option.none();
  };

  // The loop is released before a host callback's throw goes back to its caller, so the inbox is
  // never wedged even if draining throws outside step/admit/perform.
  const run = () => {
    running = true;
    const drained = Result.try({ try: drainInbox, catch: (fault) => fault });
    running = false;

    if (Result.isFailure(drained)) {
      if (!isStopped(world.life))
        Result.try({ try: () => stop(drained.failure), catch: () => undefined });

      // oxlint-disable-next-line lint-bomb/no-throw-in-core -- an unexpected drain throw stops the Runtime and returns to its caller after releasing the loop
      throw drained.failure;
    }

    if (Option.isSome(drained.success))
      // oxlint-disable-next-line lint-bomb/no-throw-in-core -- a host callback's throw goes back to its caller, after the loop is released
      throw drained.success.value.fault;
  };

  const input = (next: Input) => {
    inbox.push(next);

    if (!running) run();
  };

  // A public call the Runtime's life rejects throws the error its verdict names and runs nothing.
  const check = (next: Input, what: string) => {
    const verdict = admit(world.life, next);

    if (Verdict.$is("Reject")(verdict))
      return raise(flowError([lifeRejection(verdict.code, what, what, endedBy(world.life))]));
  };

  const offer = (next: Input, what: string) => {
    drainPagehideCalls(true);
    check(next, what);
    input(next);
  };

  return {
    input,
    offer,
    listen: () => {
      edge.listen();

      if (!onlineSubscribed) {
        onlineSubscribed = true;
        work.finalize(
          Context.get(
            options.platform,
            ConnectionRestored,
          )(() => input(Input.ConnectionRestored())),
        );
      }
    },
    verdict: (next: Input) => admit(world.life, next),
    // The Runtime's failure, once its life is Stopped: the defect that stopped it.
    ended: Deferred.await(disposed),
    machines,
    // The Runtime's work, whose tasks are judged as the driver's own are: a host's Effect runs here.
    work,
    world: () => world,
    // What the Runtime's readers see: its last publication.
    publication,
    // The actors the steps touched since the last take, for the test tooling's drift checks.
    takeTouched: () => {
      const taken = Option.match(touched, {
        onNone: () => Touched.All(),
        onSome: (since) => Touched.Some(since),
      });

      touched = Option.some({ actors: new Set(), scopes: new Map() });

      return taken;
    },
    pending: () => inbox.length > 0,
    stored: () => edge.settled(),
    // The edge's phase and captured keys, for the test tooling's cut.
    edge: () => edge.view(),
    send: (
      actor: { readonly machine: string; readonly name: string },
      tag: string,
      payload: Values,
    ) => {
      const event = machines.get(actor.machine)?.events.get(tag);

      const decoded =
        event !== undefined && event.public
          ? admitted(event.walk, event.names, payload)
          : Option.none<Values>();

      drainPagehideCalls(true);
      check(Input.Send({ actor, tag, payload }), `send ${tag} to ${actor.name}`);

      // An internal, unknown or invalid event throws InvalidEvent and starts no turn.
      if (Option.isNone(decoded))
        return raise(
          flowError([
            {
              code: "InvalidEvent",
              path: [actor.machine, tag],
              details: { reason: "NotPublic", name: tag, other: actor.machine },
            },
          ]),
        );

      input(Input.Send({ actor, tag, payload: decoded.value }));
    },
    // The work a failed cleanup ran for, by where it ran: a call's actor and operation, or none.
    workAt: (at: ReadonlyArray<string>) => Option.fromUndefinedOr(workOfTask.get(at.at(-1) ?? "")),
    // Interrupts currently active operation calls on pagehide so cleanups run best-effort before tab death.
    interruptCalls: () => {
      for (const [key, id] of Array.from(activeCalls)) {
        pagehidePendingCleanups.add(key);

        if (streamCallIds.has(id)) pagehideStreamCalls.add(id);

        if (!pagehideCalls.has(id)) pagehideCalls.set(id, Option.none());
        work.cancel(key);
      }
    },
    resumeAfterPagehide: () => {
      const resumed = Array.from(pagehideStreamCalls);
      pagehideStreamCalls.clear();

      if (resumed.length > 0) input(Input.PageResumed({ calls: resumed }));
      drainPagehideCalls(true);
    },
    hasPagehideCleanups: () => pagehidePendingCleanups.size > 0,
    isPagehideCancel: (at: ReadonlyArray<string>) => pagehidePendingCleanups.has(at.at(-1) ?? ""),
    openStoreListen: (req: {
      readonly target: Extract<StreamTarget, { readonly _tag: "StoreListen" }>;
      // FLOW_STATE_ALLOW_UNKNOWN: store listener takes a validated StreamContract object.
      readonly stream: unknown;
      readonly input: Values;
      readonly callbacks: StoreListenerCallbacks;
    }) => {
      const compiled = storeStreamOperationOf(req.stream);
      const parsed = admitted(compiled.walk.input, compiled.inputFields, req.input);

      if (Option.isNone(parsed))
        return raise(
          flowError([
            {
              code: "InvalidUsage",
              path: ["openStoreListen", compiled.contract],
              details: { reason: "Arguments", name: "input" },
            },
          ]),
        );

      storeListeners.set(req.target.listenerId, req.callbacks);
      offer(
        Input.OpenStoreListen({ target: req.target, compiled, input: parsed.value }),
        `openStoreListen ${req.target.listenerId}`,
      );

      return {
        stop: () =>
          Effect.sync(() => {
            if (
              Verdict.$is("Run")(
                admit(world.life, Input.CloseStoreListen({ listenerId: req.target.listenerId })),
              )
            )
              input(Input.CloseStoreListen({ listenerId: req.target.listenerId }));
            storeListeners.delete(req.target.listenerId);
          }),
      };
    },
  };
};

/**
 * A Runtime's driver.
 */
export type Driver = ReturnType<typeof makeDriver>;
