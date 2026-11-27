import { Brand, Data, Option, Result, Struct } from "effect";
import { RuntimeDefaults } from "./defaults.ts";
import { makeTxAlarms } from "./alarms.ts";
import type { Compiled, Operation, StepSchedule, Values } from "./compiled.ts";
import { defect } from "./defect.ts";
import { makeTxEntries } from "./entry-tx.ts";
import { addTouchedReaders } from "./read-rows.ts";
import { makeFollowing } from "./following.ts";
import { makeMailbox } from "./mailbox.ts";
import type { OwedId } from "./ledger.ts";
import type { Evidence } from "./evidence.ts";
import { LOCAL_PREFIX } from "./identity.ts";
import { Act, evidenceOf } from "./evidence-of.ts";
import { joinScopes, type Scopes } from "./scopes.ts";
import {
  type ActivationId,
  type ActorId,
  actorKey,
  type ArmingId,
  type AttemptId,
  type LaneId,
  byStart,
  type CallId,
  type ChainId,
  Command,
  type Displaced,
  type Incarnation,
  type IncarnationId,
  type Issue,
  type Lane,
  Phase,
  rootOf,
  type TicketId,
  type Use,
  waitOf,
  type World,
} from "./world.ts";
import {
  type StreamHolder,
  type StreamSession,
  type StreamSessionId,
  type StreamSessionKey,
  StreamPhase,
  StreamTarget,
} from "./stream-world.ts";

/**
 * What one step returns: the next world, its commands and its evidence, in order.
 */
export type Out = {
  readonly world: World;
  readonly commands: ReadonlyArray<Command>;
  readonly evidence: ReadonlyArray<Evidence>;
  readonly touched: Touched;
};

/**
 * The actors a step touched, by key: each whose incarnation, lanes, uses, mail, alarms, owed rows,
 * read slots, placements, releasing calls, read contracts, withheld state, ended state, displaced
 * Attempts or carried parts it wrote, and for each actor a change was applied to, the scopes its
 * changes touched. `All` when it moved the Runtime's life or replaced one of those maps whole.
 *
 * **When to use**
 *
 * By a reader that checks what a step changed, such as the test tooling's drift checks after each
 * step: the actors left out are the same as before the step.
 */
export type Touched = Data.TaggedEnum<{
  All: {};
  Some: { actors: ReadonlySet<string>; scopes: ReadonlyMap<string, Scopes> };
}>;

/**
 * Constructors and matchers for {@link Touched}.
 */
export const Touched = Data.taggedEnum<Touched>();

/**
 * The machines a Runtime runs, by machine id.
 */
export type Machines = ReadonlyMap<string, Compiled>;

/**
 * A step's environment: the Runtime Clock's time, the boot's session seed, how the Runtime admits a
 * value (deep-frozen in dev and test hosts, as it is; unchanged in production), and how the host
 * steps an Effect Schedule.
 */
export type Env = {
  readonly now: number;
  readonly seed: string;
  readonly admit: <A>(value: A) => A;
  readonly step: StepSchedule;
};

/**
 * Whether a lane is InFlight: every phase but Held.
 */
export const isInFlight = (lane: Lane) => !Phase.$is("Held")(lane.head.phase);

/**
 * The fields of a record a list names.
 */
export const pick = (input: Values, fields: ReadonlyArray<string>) => Struct.pick(input, fields);

/**
 * A minted id as its kind: the mint is the one place ids of each kind are made.
 */
const branded = <Id extends string>(id: string) =>
  // SAFETY: the world's mint makes each id once, under the kind its prefix names (Ids).
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a brand is type-only; the mint is where it is given
  id as Id;

// The brands the mint gives its counted kinds: activations, armings and chains.
const activationOf = Brand.nominal<ActivationId>();

const armingOf = Brand.nominal<ArmingId>();

const chainOf = Brand.nominal<ChainId>();

type Ids = {
  readonly call: CallId;
  readonly ticket: TicketId;
  readonly owed: OwedId;
  readonly inc: IncarnationId;
  readonly stream: StreamSessionId;
};

type MapField = {
  readonly [K in keyof World]: World[K] extends ReadonlyMap<infer _K, infer _V> ? K : never;
}[keyof World];

type Indexed =
  | "incarnations"
  | "displaced"
  | "lanes"
  | "entries"
  | "slots"
  | "placements"
  | "releasing"
  | "releasingByActor"
  | "streams"
  | "streamByKey"
  | "streamCallOwner"
  | "streamHolders"
  | "streamsOfActor"
  | "flappingSessions"
  | "streamsByContractKey"
  | "storeOperations"
  | "mail"
  | "alarms"
  | "uses"
  | "lanesOfActor"
  | "alarmsOfActor"
  | "laneOfWait"
  | "consumersOf";

/**
 * A World map a step writes entry by entry with `put` and `drop`.
 */
export type Plain = Exclude<MapField, Indexed>;

// The maps kept by actor key: writing one of their entries touches that actor.
const BY_ACTOR: ReadonlySet<MapField> = new Set([
  "owed",
  "carried",
  "records",
  "ended",
  "withheld",
]);

type KeyIn<F extends MapField> = World[F] extends ReadonlyMap<infer K, infer _V> ? K : never;

type ValueIn<F extends MapField> = World[F] extends ReadonlyMap<infer _K, infer V> ? V : never;

type Draft = { -readonly [K in keyof World]: World[K] };

// The worlds a step returned that no step has taken and no reader has kept, each with the maps it
// alone holds: the next step owns those. A world a step took is spent.
const handed = new WeakMap<World, ReadonlySet<MapField>>();
const spent = new WeakSet<World>();

/**
 * Keeps a world past the next step: that step copies the maps it writes instead of taking them.
 *
 * **When to use**
 *
 * By a reader that holds a world while later steps run, such as a Story's cut read after its run.
 * A reader that reads a world at once and lets it go needs nothing.
 */
export const retain = (world: World) => void handed.delete(world);

/**
 * One step's working state: the world it replaces, the commands and evidence it returns, and its
 * environment. Every module of the step reads and writes through it.
 *
 * **Details**
 *
 * A world a step returns is handed to the next step, which writes in place the maps that world
 * alone holds, so a step costs what it changes, never the world's size; the world it was handed is
 * spent. Any other map, and every map of a world a reader retained, is never written: it is copied
 * once, on its first write in the step. Ids come from the world's counter and the boot's seed, so a step replays
 * exactly.
 */
export const makeTx = (machines: Machines, world0: World, env: Env) => {
  if (spent.has(world0)) defect("a world was stepped after a step took it");

  const owned = handed.get(world0);

  if (owned !== undefined) {
    handed.delete(world0);
    spent.add(world0);
  }

  const world: Draft = { ...world0 };
  const copied = new Set<MapField>(owned);
  const dirty = new Set<string>();
  // The actors this step touched beyond `dirty`'s (`Out.touched`), and whether it touched every
  // actor: it moved the life or replaced an actor-keyed map whole.
  const touched = new Set<string>();
  let touchedAll = false;
  // The scopes each actor's applied changes touched this step, by actor key.
  const scoped = new Map<string, Scopes>();
  // The identities whose lanes changed since their keys and pauses were last re-checked.
  let moved = new Set<string>();
  const commands: Array<Command> = [];
  const evidence: Array<Evidence> = [];

  const own = <F extends MapField>(field: F, map: Map<KeyIn<F>, ValueIn<F>>) => {
    Object.assign(world, { [field]: map });
    copied.add(field);

    return map;
  };

  const draft = <F extends MapField>(field: F) => {
    // SAFETY: a World map field holds exactly the keys and values its type names, and a copied
    // field holds the Map the step made.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the indexed access type is the map's own type, which TypeScript cannot narrow from a generic field
    const map = world[field] as Map<KeyIn<F>, ValueIn<F>>;

    return copied.has(field) ? map : own(field, new Map(map));
  };

  const put = <F extends Plain>(field: F, key: KeyIn<F>, value: ValueIn<F>) => {
    if (BY_ACTOR.has(field)) touched.add(String(key));
    draft(field).set(key, value);
  };

  const drop = <F extends Plain>(field: F, key: KeyIn<F>) => {
    if (BY_ACTOR.has(field)) touched.add(String(key));
    draft(field).delete(key);
  };

  const replace = <F extends Plain>(field: F, map: Map<KeyIn<F>, ValueIn<F>>) => {
    if (BY_ACTOR.has(field)) touchedAll = true;
    own(field, map);
  };

  const mint = <K extends keyof Ids>(kind: K) => {
    world.counter += 1;

    return branded<Ids[K]>(`${kind}-${env.seed}-${world.counter}`);
  };

  const mintAttempt = () => {
    world.attempts += 1;

    return branded<AttemptId>(`att-${env.seed}-${world.attempts}`);
  };

  // An incarnation's id, with the count it was minted at: the order incarnations started in.
  const mintIncarnation = () => {
    const id = mint("inc");

    return { id, started: world.counter };
  };

  const mintActivation = () => activationOf((world.counter += 1));

  // A position in the Runtime's one order: larger than every earlier one, never saved.
  const mintPosition = () => (world.counter += 1);

  const mintArming = () => armingOf((world.counter += 1));

  // Chains have their own count, never reset, so a chain cleared early never gives its id again;
  // apart from the shared counter, so starting one shifts no other minted id.
  const mintChain = () => {
    world.chainCount += 1;

    return chainOf(world.chainCount);
  };

  const addTo = (
    field:
      | "lanesOfActor"
      | "alarmsOfActor"
      | "consumersOf"
      | "streamsOfActor"
      | "streamsByContractKey",
    key: string,
    member: string,
  ) => {
    const index = draft(field);
    index.set(key, new Set(index.get(key)).add(member));
  };

  const removeFrom = (
    field:
      | "lanesOfActor"
      | "alarmsOfActor"
      | "consumersOf"
      | "streamsOfActor"
      | "streamsByContractKey",
    key: string,
    member: string,
  ) => {
    const index = draft(field);
    const members = new Set(index.get(key));
    members.delete(member);

    if (members.size === 0) index.delete(key);
    else index.set(key, members);
  };

  const putIncarnation = (incarnation: Incarnation) => {
    const key = actorKey(incarnation.actor);
    const before = world.incarnations.get(key);
    draft("incarnations").set(key, incarnation);
    dirty.add(key);

    if (before?.bound === incarnation.bound) return;

    for (const provider of before?.bound.values() ?? [])
      removeFrom("consumersOf", actorKey(provider), key);

    for (const provider of incarnation.bound.values())
      addTo("consumersOf", actorKey(provider), key);
  };

  const dropIncarnation = (actor: ActorId) => {
    const key = actorKey(actor);
    const before = world.incarnations.get(key);

    if (before === undefined) return;
    draft("incarnations").delete(key);
    dirty.add(key);

    for (const provider of before.bound.values())
      removeFrom("consumersOf", actorKey(provider), key);
  };

  const consumersOf = (provider: ActorId) =>
    [...(world.consumersOf.get(actorKey(provider)) ?? [])]
      .flatMap((key) => Option.toArray(Option.fromUndefinedOr(world.incarnations.get(key))))
      .toSorted(byStart);

  const unwait = (id: LaneId, lane: Lane) => {
    const wait = waitOf(lane);

    if (Option.isSome(wait) && world.laneOfWait.get(wait.value) === id)
      draft("laneOfWait").delete(wait.value);
  };

  const putLane = (id: LaneId, lane: Lane) => {
    const key = actorKey(lane.actor);
    const before = world.lanes.get(id);
    draft("lanes").set(id, lane);
    dirty.add(key);
    moved.add(key);

    if (before === undefined) addTo("lanesOfActor", key, id);
    else unwait(id, before);

    const wait = waitOf(lane);

    if (Option.isSome(wait)) draft("laneOfWait").set(wait.value, id);
  };

  const dropLane = (id: LaneId) => {
    const before = world.lanes.get(id);

    if (before === undefined) return;

    const key = actorKey(before.actor);
    draft("lanes").delete(id);
    dirty.add(key);
    moved.add(key);
    removeFrom("lanesOfActor", key, id);
    unwait(id, before);
  };

  const putDisplaced = (key: string, displaced: Displaced) => {
    draft("displaced").set(key, displaced);
    touched.add(actorKey(displaced.actor));
  };

  const dropDisplaced = (key: string) => {
    const before = world.displaced.get(key);

    if (before === undefined) return;
    draft("displaced").delete(key);
    touched.add(actorKey(before.actor));
  };

  const lanesOf = (actor: ActorId) =>
    [...(world.lanesOfActor.get(actorKey(actor)) ?? [])].flatMap((id) =>
      Option.toArray(
        Option.map(Option.fromUndefinedOr(world.lanes.get(id)), (l) => [id, l] as const),
      ),
    );

  const laneWaiting = (wait: string) =>
    Option.flatMap(Option.fromUndefinedOr(world.laneOfWait.get(wait)), (id) =>
      Option.map(Option.fromUndefinedOr(world.lanes.get(id)), (lane) => [id, lane] as const),
    );

  const putUses = (actor: ActorId, uses: ReadonlyArray<Use>) => {
    const key = actorKey(actor);
    draft("uses").set(key, uses);
    dirty.add(key);
  };

  const dropUses = (actor: ActorId) => {
    const key = actorKey(actor);
    draft("uses").delete(key);
    dirty.add(key);
  };

  const EMPTY_STREAM_CALLS: ReadonlyArray<CallId> = [];

  const sessionCallIds = (phase: StreamPhase) =>
    StreamPhase.$match(phase, {
      Waiting: () => EMPTY_STREAM_CALLS,
      Connecting: ({ call }) => [call],
      Live: ({ call }) => [call],
      Repairing: ({ call, catchUpCall }) =>
        Option.isSome(catchUpCall) ? [call, catchUpCall.value] : [call],
      Reconnecting: () => EMPTY_STREAM_CALLS,
      Flapping: () => EMPTY_STREAM_CALLS,
      Down: () => EMPTY_STREAM_CALLS,
    });

  const contractScopeKey = (session: StreamSession) =>
    StreamTarget.$match(session.target, {
      ActorHolder: ({ actor, subject }) =>
        `${actorKey(actor)}\u0000${Option.getOrElse(subject, () => "")}\u0000${session.contract}\u0000${session.keyText}`,
      StoreListen: ({ scopeKey }) =>
        `store\u0000${scopeKey}\u0000${session.contract}\u0000${session.keyText}`,
    });

  const syncStreamCalls = (
    id: StreamSessionId,
    before: Option.Option<StreamSession>,
    next: StreamPhase,
  ) => {
    const prevCalls = Option.match(before, {
      onNone: () => [],
      onSome: (s) => sessionCallIds(s.phase),
    });

    const nextCalls = sessionCallIds(next);

    if (prevCalls.length === 0 && nextCalls.length === 0) return;
    const owners = draft("streamCallOwner");

    for (const c of prevCalls) if (!nextCalls.includes(c)) owners.delete(c);

    for (const c of nextCalls) owners.set(c, id);
  };

  const syncStreamFlapping = (
    id: StreamSessionId,
    before: Option.Option<StreamSession>,
    next: StreamPhase,
  ) => {
    if (StreamPhase.$is("Flapping")(next)) draft("flappingSessions").set(id, id);
    else if (Option.exists(before, (s) => StreamPhase.$is("Flapping")(s.phase)))
      draft("flappingSessions").delete(id);
  };

  const putStream = (session: StreamSession) => {
    const before = Option.fromUndefinedOr(world.streams.get(session.id));
    draft("streams").set(session.id, session);
    draft("streamByKey").set(session.keyTextKey, session.id);

    syncStreamCalls(session.id, before, session.phase);
    syncStreamFlapping(session.id, before, session.phase);

    if (Option.isNone(before)) {
      if (StreamTarget.$is("ActorHolder")(session.target))
        addTo("streamsOfActor", actorKey(session.target.actor), session.id);
      addTo("streamsByContractKey", contractScopeKey(session), session.id);
    }

    if (StreamTarget.$is("ActorHolder")(session.target))
      touched.add(actorKey(session.target.actor));
  };

  const dropStream = (id: StreamSessionId) => {
    const before = world.streams.get(id);

    if (before === undefined) return;
    draft("streams").delete(id);
    draft("streamByKey").delete(before.keyTextKey);

    const prevCalls = sessionCallIds(before.phase);

    if (prevCalls.length > 0) {
      const owners = draft("streamCallOwner");

      for (const c of prevCalls) owners.delete(c);
    }

    if (StreamPhase.$is("Flapping")(before.phase)) draft("flappingSessions").delete(id);

    if (StreamTarget.$is("ActorHolder")(before.target)) {
      const key = actorKey(before.target.actor);
      removeFrom("streamsOfActor", key, id);
      touched.add(key);
    }

    removeFrom("streamsByContractKey", contractScopeKey(before), id);
  };

  const setStreamHolders = (key: StreamSessionKey, holders: ReadonlyMap<string, StreamHolder>) => {
    if (holders.size === 0) draft("streamHolders").delete(key);
    else draft("streamHolders").set(key, holders);
  };

  const clearStreams = () => {
    own("streams", new Map());
    own("streamByKey", new Map());
    own("streamCallOwner", new Map());
    own("streamHolders", new Map());
    own("streamsOfActor", new Map());
    own("flappingSessions", new Map());
    own("streamsByContractKey", new Map());
  };

  const putStoreOperation = (
    listenerId: string,
    compiled: Extract<Operation, { readonly _tag: "Stream" }>,
  ) => void draft("storeOperations").set(listenerId, compiled);

  const dropStoreOperation = (listenerId: string) =>
    void draft("storeOperations").delete(listenerId);

  const entriesTx = makeTxEntries({
    world: () => world,
    draftEntries: () => draft("entries"),
    draftSlots: () => draft("slots"),
    draftPlacements: () => draft("placements"),
    draftReleasing: () => draft("releasing"),
    draftReleasingByActor: () => draft("releasingByActor"),
    clearReadMaps: () => {
      own("slots", new Map());
      own("placements", new Map());
    },
    touchActor: (key) => void touched.add(key),
    touchAll: () => void (touchedAll = true),
  });

  // ── alarms: one per owner fact (`alarms.ts`).
  const alarms = makeTxAlarms({
    world: () => world,
    draftAlarms: () => draft("alarms"),
    clearWake: () => void (world.wake = Option.none()),
    setWake: (next) => void (world.wake = next),
    addOfActor: (owner, key) => addTo("alarmsOfActor", owner, key),
    removeOfActor: (owner, key) => removeFrom("alarmsOfActor", owner, key),
    touchActor: (owner) => void touched.add(owner),
    dirtyActor: (owner) => void dirty.add(owner),
    now: env.now,
    command: (c) => void commands.push(c),
  });

  // Counts a turn's sends toward the loop guard of the admitted event it follows; fails with the
  // refusal's slot, naming that event, when they would pass the guard.
  const countSends = (count: number) => {
    const id = Option.getOrElse(chainNow(), () => defect("a turn sent outside a served item"));
    const chain = world.chains.get(id) ?? defect("a chain followed after it was cleared");

    if (chain.sent + count > RuntimeDefaults.loopGuard)
      return Result.fail(
        `loop guard: ${String(RuntimeDefaults.loopGuard)} events sent from ${chain.root}`,
      );

    put("chains", id, { ...chain, sent: chain.sent + count });

    return Result.succeed(id);
  };

  // ── mail: the mailboxes (`mailbox.ts`), each written through this step's draft.
  // The item being served and the loop guard's chain it follows: the mail its turns enqueue follows
  // the chain. An item that follows none is admitted, and starts one at the first mail it enqueues.
  const { chainNow, serving } = makeFollowing((item) => {
    const chain = mintChain();
    put("chains", chain, { root: rootOf(item), sent: 0 });

    return chain;
  });

  const mailbox = makeMailbox({
    world: () => world,
    draft: () => draft("mail"),
    replace: (mail) => void own("mail", mail),
    dirty,
    chainNow,
  });

  // A local actor never persists, whatever its machine declares.
  const declaresPersist = (actor: ActorId) =>
    machines.get(actor.machine)?.persist === true && !actor.name.startsWith(LOCAL_PREFIX);

  const persisted = (actor: ActorId) => declaresPersist(actor) && world.persistence;

  return {
    machines,
    env,
    // RETURN_TYPE: the step's draft, read as the World it becomes.
    world: (): World => world,
    put,
    drop,
    replace,
    setLife: (life: World["life"]) => {
      world.life = life;
      touchedAll = true;
    },
    setProvider: (provider: World["provider"]) => void (world.provider = provider),
    noPersistence: () => void (world.persistence = false),
    act: (a: Act) => void evidence.push(...evidenceOf(a)),
    refuse: <I extends Pick<Issue, "code" | "slot">>(
      actor: ActorId,
      issue: I,
      ending: Parameters<typeof Act.Refused>[0]["ending"] = Option.none(),
    ) => {
      evidence.push(
        ...evidenceOf(Act.Refused({ code: issue.code, actor, ending, slot: issue.slot })),
      );

      return issue;
    },
    evidenceCount: () => evidence.length,
    evidenceAt: (at: number) => Option.fromUndefinedOr(evidence[at]),
    insertAct: (at: number, a: Act) => void evidence.splice(at, 0, ...evidenceOf(a)),
    command: (c: Command) => void commands.push(c),
    commandsSince: (at: number) => commands.slice(at),
    commandCount: () => commands.length,
    mint,
    mintAttempt,
    mintIncarnation,
    mintActivation,
    mintPosition,
    mintArming,
    declaresPersist,
    persisted,
    putIncarnation,
    dropIncarnation,
    consumersOf,
    putLane,
    dropLane,
    putDisplaced,
    dropDisplaced,
    lanesOf,
    laneWaiting,
    putUses,
    dropUses,
    putStream,
    dropStream,
    setStreamHolders,
    clearStreams,
    putStoreOperation,
    dropStoreOperation,
    ...entriesTx.ops,
    touchActor: (actor: ActorId) => void touched.add(actorKey(actor)),
    ...alarms,
    ...mailbox,
    chainNow,
    serving,
    countSends,
    dirtyActors: () => dirty,
    // Notes the scopes one change applied to an actor touched.
    scopedBy: (actor: ActorId, scopes: Scopes) => {
      const key = actorKey(actor);
      const was = scoped.get(key);

      scoped.set(key, was === undefined ? scopes : joinScopes(was, scopes));
    },
    // The identities whose lanes changed since the last ask.
    takeMoved: () => {
      const taken = moved;
      moved = new Set();

      return taken;
    },
    incarnationOf: (actor: ActorId) => world.incarnations.get(actorKey(actor)),
    used: (actor: ActorId) => (world.uses.get(actorKey(actor)) ?? []).length > 0,
    out: () => {
      handed.set(world, new Set(copied));

      for (const key of dirty) touched.add(key);

      if (!touchedAll)
        addTouchedReaders(
          world,
          machines,
          entriesTx.touchedLives,
          entriesTx.touchedContracts,
          touched,
        );

      return {
        world,
        commands,
        evidence,
        touched: touchedAll ? Touched.All() : Touched.Some({ actors: touched, scopes: scoped }),
      } satisfies Out;
    },
  };
};

/**
 * One step's working state.
 */
export type Tx = ReturnType<typeof makeTx>;
