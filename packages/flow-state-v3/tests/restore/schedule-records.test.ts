import { Predicate, Schedule, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { layerIndexedDb } from "../../src/host/persistence.ts";
import { Fake, Story, type StoryRun } from "../../src/host/testing/index.ts";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "../../src/index.ts";
import { loose } from "../../src/test/loose.ts";
import { played } from "../rules/played.ts";
import { timersOf } from "../timers.ts";

// A persisted lamp with one keyed one-minute schedule `t` and an unkeyed series `s`, a step a
// minute from entry: `t`'s keys, each reason's held keys (`R:key`), its `restartOn` selection and
// whether a firing's send is refused are memory. Key `far` asks for a delay past the timer limit,
// so its start is refused. Later builds edit `t`'s fields: a reason renamed, added or reordered,
// the key's field renamed, or the selection's Schema changed (Schedules R14, its decode table).

const Written = {
  keys: Schema.Array(Schema.String),
  holds: Schema.Array(Schema.String),
  sel: Schema.Number,
  refuse: Schema.Boolean,
  n: Schema.Number,
};

const memoryOf = (keys: ReadonlyArray<string>) => ({
  keys: Flow.initial(Written.keys, keys),
  holds: Flow.initial(Written.holds, []),
  sel: Flow.initial(Schema.Number, 0),
  refuse: Flow.initial(Schema.Boolean, false),
  n: Flow.initial(Schema.Number, 0),
  ticks: Flow.initial(Schema.Array(Schema.String), []),
  steps: Flow.initial(Schema.Number, 0),
});

const Lamp = definition({
  id: "Records/Lamp",
  persist: true,
  states: ["ON"],
  events: { Set: Written },
  internalEvents: { Tick: { id: Schema.String }, Step: {} },
  memory: memoryOf([]),
  schedules: {
    t: { key: { id: Schema.String }, pausedBy: ["A"], restartOn: Schema.Number },
    s: {},
  },
});

const delayOf = (id: string) => (id === "far" ? 2 ** 31 : 60_000);

const unreadable = (what: string) => {
  throw new Error(`${what} cannot be read`);
};

const LampMachine = machine(Lamp, ({ S, E }) => ({
  default: S.ON,
  on: {
    Set: { updateMemory: ({ event }) => event },
    Tick: {
      updateMemory: ({ event, memory }) =>
        memory.refuse ? unreadable("the firing") : { ticks: [...memory.ticks, event.id] },
    },
    Step: { updateMemory: ({ memory }) => ({ steps: memory.steps + 1 }) },
  },
  states: {
    ON: {
      schedules: {
        s: { schedule: Schedule.spaced("1 minute"), send: E.Step },
        t: {
          keys: ({ memory }) => memory.keys.map((id) => ({ id })),
          schedule: ({ key }) => delayOf(key.id),
          send: E.Tick.from(({ key }) => ({ id: key.id })),
          restartOn: ({ memory }) => memory.sel,
          paused: { A: ({ key, memory }) => memory.holds.includes(`A:${key.id}`) },
        },
      },
    },
  },
}));

// A later build of the lamp, typed as the build it edits: its reasons, its key's field and its
// selection's Schema as the edit declares them.
type Edit = {
  readonly reasons: ReadonlyArray<string>;
  readonly field: string;
  readonly selection: "number" | "string";
};

const editedOf = (edit: Edit) => {
  const key = { [edit.field]: Schema.String };
  const selection = edit.selection === "number" ? Schema.Number : Schema.String;

  const Edited = definition({
    id: "Records/Lamp",
    persist: true,
    states: ["ON"],
    events: { Set: Written },
    internalEvents: { Tick: { id: Schema.String }, Step: {} },
    memory: memoryOf([]),
    schedules: { t: { key, pausedBy: edit.reasons, restartOn: selection }, s: {} },
  });

  const idOf = (k: Readonly<Record<string, string>>) => k[edit.field] ?? "";

  const built: typeof LampMachine = loose(
    machine(Edited, ({ S, E }) => ({
      default: S.ON,
      on: {
        Set: { updateMemory: ({ event }) => event },
        Tick: { updateMemory: ({ event, memory }) => ({ ticks: [...memory.ticks, event.id] }) },
        Step: { updateMemory: ({ memory }) => ({ steps: memory.steps + 1 }) },
      },
      states: {
        ON: {
          schedules: {
            s: { schedule: Schedule.spaced("1 minute"), send: E.Step },
            t: loose({
              keys: ({ memory }: { memory: { keys: ReadonlyArray<string> } }) =>
                memory.keys.map((id) => ({ [edit.field]: id })),
              schedule: ({ key }: { key: Record<string, string> }) => delayOf(idOf(key)),
              send: E.Tick.from(
                loose(({ key }: { key: Record<string, string> }) => ({ id: idOf(key) })),
              ),
              restartOn: ({ memory }: { memory: { sel: number } }) =>
                edit.selection === "number" ? memory.sel : String(memory.sel),
              paused: Object.fromEntries(
                edit.reasons.map((r) => [
                  r,
                  ({
                    key,
                    memory,
                  }: {
                    key: Record<string, string>;
                    memory: { holds: ReadonlyArray<string> };
                  }) => memory.holds.includes(`${r}:${idOf(key)}`),
                ]),
              ),
            }),
          },
        },
      },
    })),
  );

  return built;
};

const RECORD = "actor/Records/Lamp/lamp";

const setupOf = (lamp: typeof LampMachine) =>
  runtimeSetup({
    app: app({ id: "records", machines: { lamp } }),
    services: layerIndexedDb(),
    scope: "records",
    persistence: { captureMs: 0 },
  });

const lampRef = (lamp: typeof LampMachine) => actorRef(lamp, "lamp");

type Fields = {
  readonly keys: ReadonlyArray<string>;
  readonly holds: ReadonlyArray<string>;
  readonly sel: number;
  readonly refuse: boolean;
  readonly n: number;
};

const set = (fields: Partial<Fields>) =>
  Lamp.E.Set({ keys: ["k"], holds: [], sel: 0, refuse: false, n: 0, ...fields });

// FLOW_STATE_ALLOW_UNKNOWN: one timer as a snapshot shows it.
const shownOf = (one: unknown) => {
  const fields: unknown = Predicate.hasProperty(one, "key") ? one.key : {};

  const key = Predicate.isObject(fields)
    ? Object.entries(fields)
        .map(([field, value]) => `${field}=${String(value)}`)
        .join(",")
    : "-";

  if (Predicate.hasProperty(one, "dueAt")) return [`${key} due ${String(one.dueAt)}`];

  if (Predicate.hasProperty(one, "left") && Predicate.hasProperty(one, "pausedBy"))
    return [`${key} held ${String(one.left)} ${String(one.pausedBy)}`];

  return [];
};

// The lamp's armed timers at a checkpoint, as `key due dueAt` or `key held left reasons`.
const shown = (run: StoryRun<string>, name: string, lamp: typeof LampMachine) => {
  const timers: unknown = timersOf(run.checkpoints[name]?.read(lampRef(lamp)));
  const list: unknown = Predicate.hasProperty(timers, "t") ? timers.t : [];

  return (Array.isArray(list) ? Array.from<unknown>(list) : []).flatMap(shownOf).toSorted();
};

// The lamp's issues at a checkpoint, as `source slot`.
const issuesAt = (run: StoryRun<string>, name: string, lamp: typeof LampMachine) =>
  (run.checkpoints[name]?.read(lampRef(lamp))?.issues ?? []).map(
    (i) => `${String(i.path.at(-1))} ${String(i.details["slot"])}`,
  );

// The lamp's saved record at a checkpoint: its format and its schedule `t`'s timers, wherever the
// record's body keeps the schedules of state ON.
const savedAt = (run: StoryRun<string>, name: string) => {
  const text = run.checkpoints[name]?.records.stored.get(RECORD) ?? "{}";
  const json: unknown = JSON.parse(text);
  const body: unknown = Predicate.hasProperty(json, "body") ? json.body : json;
  const schedules: unknown = Predicate.hasProperty(body, "schedules") ? body.schedules : {};
  const on: unknown = Predicate.hasProperty(schedules, "ON") ? schedules.ON : {};

  return {
    format: Predicate.hasProperty(json, "format") ? json.format : undefined,
    t: Predicate.hasProperty(on, "t") ? on.t : undefined,
    s: Predicate.hasProperty(on, "s") ? on.s : undefined,
  };
};

// A record a format-5 build saved: `k` due at one minute, `j` held by A with half a minute left,
// `m` idle, and the series `s` at its third step, due at three minutes.
const FORMAT_FIVE =
  '{"baselines":{},"context":{},"format":5,"graph":{},"machine":"Records/Lamp",' +
  '"memory":{"holds":["A:j"],"keys":["j","k","m"],"n":0,"refuse":false,"sel":0,"steps":2,' +
  '"ticks":[]},"name":"lamp","schedules":[' +
  '{"armedAt":0,"attempt":2,"dueAt":180000,"name":"s"},' +
  '{"armedAt":0,"attempt":0,"key":{"id":"j"},"left":30000,"name":"t","pausedBy":["A"]},' +
  '{"armedAt":0,"attempt":0,"dueAt":60000,"key":{"id":"k"},"name":"t"},' +
  '{"key":{"id":"m"},"name":"t"}],"seen":{},"state":"ON"}';

const SLOTS = {
  arming: "states.ON.schedules.t.schedule",
  send: "on.Tick[0].updateMemory",
} as const;

describe("the saved timer of format 6 (Schedules R3, R14; Records R12)", () => {
  it("Schedules R14: a refused start, a baseline and a refused firing are saved in the timer of a format-6 record", async () => {
    const lamp = lampRef(LampMachine);

    const run = await played(
      Story.app(setupOf(LampMachine), { id: "records/format-six", fixtures: [], runRules: [] })
        .ensure(lamp)
        .send(lamp, set({ keys: ["far", "k"], refuse: true }))
        .advance("1 minute")
        .checkpoint("saved"),
    );

    expect(savedAt(run, "saved")).toMatchObject({
      format: 9,
      t: [
        // oxlint-disable-next-line lint-bomb/no-hand-tagged-literal -- asserts encoded JSON schedule record shape from storage
        { key: { id: "far" }, selection: "0", arming: { _tag: "Refused", slot: SLOTS.arming } },
        {
          key: { id: "k" },
          selection: "0",
          // oxlint-disable-next-line lint-bomb/no-hand-tagged-literal -- asserts encoded JSON schedule record shape from storage
          arming: { _tag: "Idle" },
          firing: { slot: SLOTS.send },
        },
      ],
    });
  });

  it("Schedules R14 decode table: a format-5 record restores due, held and idle keyed timers and an unkeyed series at its third step as they were, reads its first baseline silently, and saves as format 8", async () => {
    const lamp = lampRef(LampMachine);

    const run = await played(
      Story.app(setupOf(LampMachine), { id: "records/format-five", fixtures: [], runRules: [] })
        .world(Fake.storage.put(RECORD, FORMAT_FIVE))
        .reload()
        .ensure(lamp)
        .checkpoint("restored")
        .send(lamp, set({ keys: ["j", "k", "m"], holds: ["A:j"], n: 1 }))
        .checkpoint("saved"),
    );

    expect({
      restored: shown(run, "restored", LampMachine),
      series: timersOf(run.checkpoints.restored.read(lamp)),
      saved: savedAt(run, "saved"),
    }).toMatchObject({
      restored: ["id=j held 30000 A", "id=k due 60000"],
      series: { s: { dueAt: 180_000 } },
      saved: {
        format: 9,
        // oxlint-disable-next-line lint-bomb/no-hand-tagged-literal -- asserts encoded JSON schedule record shape from storage
        s: { arming: { _tag: "Due", armedAt: 0, attempt: 2, dueAt: 180_000 } },
        t: [
          {
            key: { id: "j" },
            selection: "0",
            reasons: ["A"],
            // oxlint-disable-next-line lint-bomb/no-hand-tagged-literal -- asserts encoded JSON schedule record shape from storage
            arming: { _tag: "Held", left: 30_000 },
          },
          // oxlint-disable-next-line lint-bomb/no-hand-tagged-literal -- asserts encoded JSON schedule record shape from storage
          { key: { id: "k" }, selection: "0", arming: { _tag: "Due", dueAt: 60_000 } },
          // oxlint-disable-next-line lint-bomb/no-hand-tagged-literal -- asserts encoded JSON schedule record shape from storage
          { key: { id: "m" }, selection: "0", arming: { _tag: "Idle" } },
        ],
      },
    });
  });

  it("Records R12, Schedules R14 decode table: a format-5 due timer restored twenty seconds after it was saved fires at the time it saved, never read as the time left of a held one", async () => {
    const lamp = lampRef(LampMachine);

    const run = await played(
      Story.app(setupOf(LampMachine), {
        id: "records/format-five-later",
        fixtures: [],
        runRules: [],
      })
        .world(Fake.storage.put(RECORD, FORMAT_FIVE))
        .advance("20 seconds")
        .reload()
        .ensure(lamp)
        .advance("40 seconds")
        .checkpoint("due"),
    );

    expect(run.checkpoints.due.read(lamp)?.memory.ticks).toEqual(["k"]);
  });
});

// The saved lamp: `k` armed at ten seconds and held by A since twenty, with fifty seconds left.
const savedHeld = Story.app(setupOf(LampMachine), {
  id: "records/held",
  fixtures: [],
  runRules: [],
})
  .ensure(lampRef(LampMachine))
  .advance("10 seconds")
  .send(lampRef(LampMachine), set({ keys: ["k"] }))
  .advance("10 seconds")
  .send(lampRef(LampMachine), set({ keys: ["k"], holds: ["A:k"] }))
  .checkpoint("saved");

// The saved records restored under a later build at thirty seconds, then the clock run out.
const restoredUnder = async (edit: Edit, holds: ReadonlyArray<string>) => {
  const saved = await played(savedHeld);
  const lamp = editedOf(edit);

  const run = await played(
    Story.app(setupOf(lamp), { id: "records/edited", fixtures: [], runRules: [] })
      .world(
        ...[...saved.checkpoints.saved.records.stored].map(([key, text]) =>
          Fake.storage.put(key, text),
        ),
      )
      .advance("30 seconds")
      .reload()
      .ensure(lampRef(lamp))
      .checkpoint("woke")
      .send(lampRef(lamp), set({ keys: ["k"], holds, n: 1 }))
      .checkpoint("restored")
      .advance("10 minutes")
      .checkpoint("ended"),
  );

  return {
    woke: shown(run, "woke", lamp),
    restored: shown(run, "restored", lamp),
    issues: issuesAt(run, "restored", lamp),
    ticks: run.checkpoints.ended.read(lampRef(lamp))?.memory.ticks ?? [],
  };
};

describe("restore after the schedule's fields are edited (Schedules R14, its decode table)", () => {
  it("Schedules R14: a pause reason renamed is the old name dropped and the new one read fresh: the hold resumes from its left and fires once", async () => {
    expect(
      await restoredUnder({ reasons: ["Z"], field: "id", selection: "number" }, ["A:k"]),
    ).toEqual({
      woke: ["id=k due 80000"],
      restored: ["id=k due 80000"],
      issues: [],
      ticks: ["k"],
    });
  });

  it("Schedules R14: a pause reason added holds silently when it reads true, and the saved one keeps its hold", async () => {
    expect(
      await restoredUnder({ reasons: ["A", "B"], field: "id", selection: "number" }, [
        "A:k",
        "B:k",
      ]),
    ).toEqual({
      woke: ["id=k held 50000 A"],
      restored: ["id=k held 50000 A,B"],
      issues: [],
      ticks: [],
    });
  });

  it("Schedules R14: pause reasons reordered keep the hold by name", async () => {
    expect(
      await restoredUnder({ reasons: ["B", "A"], field: "id", selection: "number" }, ["A:k"]),
    ).toEqual({
      woke: ["id=k held 50000 A"],
      restored: ["id=k held 50000 A"],
      issues: [],
      ticks: [],
    });
  });

  it("Schedules R14: a key whose field is renamed is a keying change: the saved timer is dropped and the listed key starts from step one", async () => {
    expect(await restoredUnder({ reasons: ["A"], field: "room", selection: "number" }, [])).toEqual(
      {
        woke: ["room=k held 60000 A"],
        restored: ["room=k due 90000"],
        issues: [],
        ticks: ["k"],
      },
    );
  });

  it("Schedules R14: a selection whose Schema changed is no baseline: the restore reads it silently and starts nothing", async () => {
    expect(await restoredUnder({ reasons: ["A"], field: "id", selection: "string" }, [])).toEqual({
      woke: ["id=k held 50000 A"],
      restored: ["id=k due 80000"],
      issues: [],
      ticks: ["k"],
    });
  });
});

// A lamp whose unkeyed schedule `t` arms on entry, created asking for a delay past the limit.
const Far = definition({
  id: "Records/Far",
  persist: true,
  states: ["ON"],
  events: { Set: { n: Schema.Number } },
  internalEvents: { Tick: {} },
  memory: { n: Flow.initial(Schema.Number, 0), ticks: Flow.initial(Schema.Number, 0) },
  schedules: { t: {} },
});

const FarMachine = machine(Far, ({ S, E }) => ({
  default: S.ON,
  on: {
    Set: { updateMemory: ({ event }) => event },
    Tick: { updateMemory: ({ memory }) => ({ ticks: memory.ticks + 1 }) },
  },
  states: {
    ON: {
      schedules: {
        t: { schedule: ({ memory }) => (memory.n === 0 ? 2 ** 31 : 60_000), send: E.Tick },
      },
    },
  },
}));

describe("a start refused at creation (Schedules R1, R11, R14)", () => {
  it("Schedules R11: a start refused at creation is its timer's Refused arming with its issue, kept across a reload, and armed once its delay reads valid", async () => {
    const far = actorRef(FarMachine, "far");

    const run = await played(
      Story.app(
        runtimeSetup({
          app: app({ id: "records-far", machines: { far: FarMachine } }),
          services: layerIndexedDb(),
          scope: "records-far",
          persistence: { captureMs: 0 },
        }),
        { id: "records/refused-at-creation", fixtures: [], runRules: [] },
      )
        .ensure(far)
        .checkpoint("created")
        .reload()
        .ensure(far)
        .checkpoint("reloaded")
        .send(far, Far.E.Set({ n: 1 }))
        .checkpoint("valid")
        .advance("1 minute")
        .checkpoint("fired"),
    );

    const at = (name: "created" | "reloaded" | "valid" | "fired") => {
      const snapshot = run.checkpoints[name].read(far);

      return {
        issues: (snapshot?.issues ?? []).map(
          (i) => `${String(i.path.at(-1))} ${String(i.details["slot"])}`,
        ),
        ticks: snapshot?.memory.ticks,
      };
    };

    expect((["created", "reloaded", "valid", "fired"] as const).map(at)).toEqual([
      { issues: [`schedule t ${SLOTS.arming}`], ticks: 0 },
      { issues: [`schedule t ${SLOTS.arming}`], ticks: 0 },
      { issues: [], ticks: 0 },
      { issues: [], ticks: 1 },
    ]);
  });
});

// A lamp whose key's field is a number saved as text by its declared Schema.
const Coded = definition({
  id: "Records/Coded",
  persist: true,
  states: ["ON"],
  events: {},
  internalEvents: { Tick: {} },
  memory: { ticks: Flow.initial(Schema.Number, 0) },
  schedules: { t: { key: { id: Schema.NumberFromString } } },
});

const CodedMachine = machine(Coded, ({ S, E }) => ({
  default: S.ON,
  on: { Tick: { updateMemory: ({ memory }) => ({ ticks: memory.ticks + 1 }) } },
  states: {
    ON: { schedules: { t: { keys: () => [{ id: 1 }], schedule: "1 minute", send: E.Tick } } },
  },
}));

describe("a key saved by its declared Schema (Schedules R14, selectionCodec)", () => {
  it("Schedules R14: a timer's key is saved as its declared key Schema encodes it, and restores as the same timer", async () => {
    const coded = actorRef(CodedMachine, "coded");

    const setup = runtimeSetup({
      app: app({ id: "records-coded", machines: { coded: CodedMachine } }),
      services: layerIndexedDb(),
      scope: "records-coded",
      persistence: { captureMs: 0 },
    });

    const run = await played(
      Story.app(setup, { id: "records/coded-key", fixtures: [], runRules: [] })
        .ensure(coded)
        .advance("10 seconds")
        .checkpoint("saved")
        .reload()
        .ensure(coded)
        .advance("1 minute")
        .checkpoint("fired"),
    );

    const text = run.checkpoints.saved.records.stored.get("actor/Records/Coded/coded") ?? "";

    expect({
      key: text.includes('"key":{"id":"1"}'),
      ticks: run.checkpoints.fired.read(coded)?.memory.ticks,
    }).toEqual({ key: true, ticks: 1 });
  });
});

// A lamp whose unkeyed series `u` arms on entry, its delay computed from memory: once `broken`
// is set, the delay throws when it is read again.
const Series = definition({
  id: "Records/Series",
  persist: true,
  states: ["ON"],
  events: { Break: {} },
  internalEvents: { Tick: {} },
  memory: { broken: Flow.initial(Schema.Boolean, false), ticks: Flow.initial(Schema.Number, 0) },
  schedules: { u: {} },
});

const SeriesMachine = machine(Series, ({ S, E }) => ({
  default: S.ON,
  on: {
    Break: { updateMemory: () => ({ broken: true }) },
    Tick: { updateMemory: ({ memory }) => ({ ticks: memory.ticks + 1 }) },
  },
  states: {
    ON: {
      schedules: {
        u: {
          schedule: ({ memory }) =>
            memory.broken ? unreadable("the series") : Schedule.spaced("1 minute"),
          send: E.Tick,
        },
      },
    },
  },
}));

describe("a series whose delay throws at a wake (Schedules R4, R14, its decode table)", () => {
  it("Schedules R4: a series whose delay throws at the wake keeps its deadline with its issue, fires once, then is idle with the firing's issue", async () => {
    const lamp = actorRef(SeriesMachine, "series");

    const run = await played(
      Story.app(
        runtimeSetup({
          app: app({ id: "records-series", machines: { series: SeriesMachine } }),
          services: layerIndexedDb(),
          scope: "records-series",
          persistence: { captureMs: 0 },
        }),
        { id: "records/series-broken", fixtures: [], runRules: [] },
      )
        .ensure(lamp)
        .advance("30 seconds")
        .send(lamp, Series.E.Break())
        .advance("10 seconds")
        .reload()
        .ensure(lamp)
        .checkpoint("woke")
        .advance("21 seconds")
        .checkpoint("fired")
        .advance("10 minutes")
        .checkpoint("ended"),
    );

    const at = (name: "woke" | "fired" | "ended") => {
      const snapshot = run.checkpoints[name].read(lamp);

      return {
        timers: timersOf(snapshot),
        issues: (snapshot?.issues ?? []).map(
          (i) => `${String(i.path.at(-1))} ${String(i.details["slot"])}`,
        ),
        ticks: snapshot?.memory.ticks,
      };
    };

    const slot = "states.ON.schedules.u.schedule";

    expect((["woke", "fired", "ended"] as const).map(at)).toEqual([
      { timers: { u: { dueAt: 60_000 } }, issues: [`schedule u ${slot}`], ticks: 0 },
      { timers: {}, issues: [`schedule u ${slot}`], ticks: 1 },
      { timers: {}, issues: [`schedule u ${slot}`], ticks: 1 },
    ]);
  });
});

describe("a resting record's issues (Schedules R5, R14)", () => {
  it("Schedules R5: a resting record's snapshot shows the issues its saved outcomes imply, as at a wake", async () => {
    const far = actorRef(FarMachine, "far");

    const run = await played(
      Story.app(
        runtimeSetup({
          app: app({ id: "records-far", machines: { far: FarMachine } }),
          services: layerIndexedDb(),
          scope: "records-far",
          persistence: { captureMs: 0 },
        }),
        { id: "records/resting-issues", fixtures: [], runRules: [] },
      )
        .ensure(far)
        .reload({ reattach: false })
        .checkpoint("resting"),
    );

    const snapshot = run.checkpoints.resting.read(far);

    expect({
      lifecycle: snapshot?.lifecycle,
      issues: (snapshot?.issues ?? []).map(
        (i) => `${String(i.path.at(-1))} ${String(i.details["slot"])}`,
      ),
    }).toEqual({ lifecycle: "active", issues: [`schedule t ${SLOTS.arming}`] });
  });
});

// A later build of the far lamp that no longer declares its schedule.
const FarPlain = definition({
  id: "Records/Far",
  persist: true,
  states: ["ON"],
  events: { Set: { n: Schema.Number } },
  internalEvents: { Tick: {} },
  memory: { n: Flow.initial(Schema.Number, 0), ticks: Flow.initial(Schema.Number, 0) },
});

const FarPlainMachine = machine(FarPlain, ({ S }) => ({
  default: S.ON,
  on: { Set: { updateMemory: ({ event }) => event } },
}));

describe("a resting record read under an edited build (Schedules R5, R14, its decode table)", () => {
  it("Schedules R5, R14: a resting record shows no issue of a schedule the build no longer declares, since the wake drops it", async () => {
    const setupOf = (lamp: typeof FarMachine) =>
      runtimeSetup({
        app: app({ id: "records-far", machines: { far: lamp } }),
        services: layerIndexedDb(),
        scope: "records-far",
        persistence: { captureMs: 0 },
      });

    const saved = await played(
      Story.app(setupOf(FarMachine), { id: "records/far-saved", fixtures: [], runRules: [] })
        .ensure(actorRef(FarMachine, "far"))
        .checkpoint("saved"),
    );

    const plain: typeof FarMachine = loose(FarPlainMachine);

    const run = await played(
      Story.app(setupOf(plain), { id: "records/far-edited-resting", fixtures: [], runRules: [] })
        .world(
          ...[...saved.checkpoints.saved.records.stored].map(([key, text]) =>
            Fake.storage.put(key, text),
          ),
        )
        .reload({ reattach: false })
        .checkpoint("resting"),
    );

    expect(run.checkpoints.resting.read(actorRef(plain, "far"))?.issues).toEqual([]);
  });
});
