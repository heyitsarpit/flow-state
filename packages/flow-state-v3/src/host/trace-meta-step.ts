import { Option } from "effect";
import { isStreamWord, type Step, StepData, type StreamWord, WorldWord } from "./testing/steps.ts";
import type { JsonRecord } from "./trace-event-types.ts";
import type { ActorSnapshotLabel, EndedCorrelation, HydrateSummary } from "./trace-meta.ts";
import type { TraceEvent } from "./trace-record.ts";
import { sameJsonValue } from "./trace-sanitize.ts";

export type HydrateAcc = {
  readonly step: number;
  readonly clientTab: string;
  readonly adoptedOnClient: Set<string>;
  readonly serverActors: Map<string, { readonly state: string; readonly memory: JsonRecord }>;
};

export type PendingRequest = {
  readonly server: string;
  readonly endpoint: string;
  readonly dropped: boolean;
};

export type EndpointPair = {
  readonly server: string;
  readonly endpoint: string;
};

export type MetaAcc = {
  readonly incarnationOrigins: Map<number, "fresh" | "restored">;
  readonly unknownSettledSteps: Map<number, number>;
  readonly timerDueAtFire: Map<number, number>;
  readonly deniedStates: Map<number, string>;
  readonly endedElapsedMs: Map<number, number>;
  readonly endedCorrelation: Map<number, EndedCorrelation>;
  readonly checkpointActors: Map<number, ReadonlyArray<ActorSnapshotLabel>>;
  readonly hydrateSummaries: Map<number, ReadonlyArray<HydrateSummary>>;
  readonly reloadNextTab: Map<number, string>;
  readonly storedActors: Set<string>;
  readonly reloadedTabs: Set<string>;
  readonly timerDue: Map<string, number>;
  readonly liveStates: Map<string, string>;
  readonly liveOrder: Array<string>;
  readonly clientStates: Map<string, string>;
  readonly clientMemories: Map<string, JsonRecord>;
  readonly mintedAt: Map<string, number>;
  readonly pendingUnknownByOp: Map<string, Array<number>>;
  readonly openReloadSteps: Array<{ readonly step: number; readonly tabName: string }>;
  readonly lastEndpointByOp: Map<string, EndpointPair>;
  readonly pendingEndedSeqByOp: Map<string, number>;
};

export type MetaCursor = {
  readonly lastRequest: PendingRequest;
  readonly currentHydrate: Option.Option<HydrateAcc>;
};

const noop = () => {};

const applyWorldWord = (word: WorldWord | StreamWord, storedActors: Set<string>) => {
  if (isStreamWord(word)) return;

  WorldWord.$match(word, {
    stored: ({ key }) => {
      if (key.startsWith("actor/")) storedActors.add(key.slice("actor/".length));
    },
    storage: ({ word: action }) => {
      if (action === "wipe") storedActors.clear();
    },
    control: noop,
    wire: noop,
    late: noop,
    cleanup: noop,
    mutated: noop,
    network: noop,
    lockLost: noop,
    locksAbsent: noop,
  });
};

const keptMemoryEntries = (existingMem: JsonRecord, serverMem: JsonRecord) =>
  Object.entries(existingMem).filter(([k, val]) => {
    const sVal = serverMem[k];

    return sVal === undefined || !sameJsonValue(val, sVal);
  });

export const flushHydrate = (
  acc: HydrateAcc,
  clientState: Map<string, string>,
  clientMemory: Map<string, JsonRecord>,
  out: Map<number, ReadonlyArray<HydrateSummary>>,
) => {
  const rows: Array<HydrateSummary> = [];

  for (const [actor, serverSnap] of acc.serverActors) {
    if (acc.adoptedOnClient.has(actor)) continue;

    const existingState = clientState.get(actor);
    const existingMem = clientMemory.get(actor);

    if (existingState === undefined || existingMem === undefined) continue;

    const kept = keptMemoryEntries(existingMem, serverSnap.memory);

    if (kept.length > 0) rows.push({ actor, state: existingState, kept });
  }

  for (const actor of acc.adoptedOnClient) {
    const state = clientState.get(actor);

    if (state !== undefined) rows.push({ actor, state, kept: [] });
  }

  if (rows.length > 0) out.set(acc.step, rows);
};

export const processStepRecord = (
  ctx: MetaAcc,
  cursor: MetaCursor,
  ev: TraceEvent,
  index: number,
  step: Step,
) => {
  if (Option.isSome(cursor.currentHydrate))
    flushHydrate(
      cursor.currentHydrate.value,
      ctx.clientStates,
      ctx.clientMemories,
      ctx.hydrateSummaries,
    );

  let nextHydrate = Option.none<HydrateAcc>();
  const stepIgnore = () => {};

  StepData.$match(step, {
    world: ({ words }) => {
      for (const word of words) applyWorldWord(word, ctx.storedActors);
    },
    disposeRuntime: ({ forget }) => {
      if (forget) ctx.storedActors.clear();
    },
    reload: ({ tab }) => {
      ctx.reloadedTabs.add(tab.name);
      ctx.openReloadSteps.push({ step: index, tabName: tab.name });
    },
    hydrate: () => {
      nextHydrate = Option.some({
        step: index,
        clientTab: ev.tab.name,
        adoptedOnClient: new Set(),
        serverActors: new Map(),
      });
    },
    checkpoint: () => {
      ctx.checkpointActors.set(
        index,
        ctx.liveOrder.flatMap((actor) => {
          const state = ctx.liveStates.get(actor);

          return state === undefined ? [] : [{ actor, state }];
        }),
      );
    },
    ensure: stepIgnore,
    create: stepIgnore,
    props: stepIgnore,
    detach: stepIgnore,
    send: stepIgnore,
    dispose: stepIgnore,
    advance: stepIgnore,
    advanceTo: stepIgnore,
    advanceNext: stepIgnore,
    together: stepIgnore,
    setContext: stepIgnore,
    closeTab: stepIgnore,
    openTab: stepIgnore,
    inTab: stepIgnore,
    hide: stepIgnore,
    show: stepIgnore,
    freeze: stepIgnore,
    resume: stepIgnore,
    dehydrate: stepIgnore,
    emits: stepIgnore,
    render: stepIgnore,
  });

  return { lastRequest: cursor.lastRequest, currentHydrate: nextHydrate };
};
