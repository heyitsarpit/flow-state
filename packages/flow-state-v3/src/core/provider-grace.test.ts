import { Duration, Option, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { compiledOf } from "../compiled-of.ts";
import { definition, Flow, machine, RuntimeDefaults } from "../index.ts";
import { Alarm, alarmKey } from "./alarms.ts";
import { alarmDrift } from "./alarm-drift.ts";
import { Input, Stored } from "./input.ts";
import { Life } from "./life.ts";
import { type Env, step } from "./step.ts";
import { emptyWorld, type World } from "./world.ts";

describe("Provider grace as a core alarm (React O1; Binding Condition 4)", () => {
  it("React O1: Input.ProviderAcquire / ProviderRelease and Alarm.ProviderGrace live in the core alarm loop", () => {
    expect([
      Input.$is("ProviderAcquire")(Input.ProviderAcquire()),
      Input.$is("ProviderRelease")(Input.ProviderRelease({ graceMs: 0 })),
      Alarm.$is("ProviderGrace")(Alarm.ProviderGrace()),
    ]).toEqual([true, true, true]);
  });

  it("React O1, Condition 4: ProviderAcquire/ProviderRelease transition cleanly across Inert, Booting, Open, Disposing, Disposed, Stopped and underflow", () => {
    const Tally = definition({
      id: "ProviderGrace/Tally",
      states: ["A"],
      events: { Bump: {} },
      memory: { n: Flow.initial(Schema.Number, 0) },
    });

    const TallyMachine = machine(Tally, ({ S }) => ({
      default: S.A,
      on: { Bump: { updateMemory: ({ memory }) => ({ n: memory.n + 1 }) } },
    }));

    const machines = new Map([[Tally.id, compiledOf(TallyMachine)]]);

    const hasProviderGrace = (w: World) =>
      [...w.alarms.values()].some((a) => Alarm.$is("ProviderGrace")(a.alarm));

    const envAt = (now: number) =>
      ({
        now,
        seed: "0".repeat(32),
        repairSlots: 4,
        admit: <A>(v: A) => v,
        step: () => Option.none(),
      }) satisfies Env;

    // Inert: ProviderAcquire -> ProviderRelease(0ms) -> Tick leaves Inert clean (dueAt deferred until Boot, zero alarmDrift).
    // Then Start -> Boot (with no re-acquire!) arms ProviderGrace at dueAt, and Tick disposes to Disposed.
    const inertAcquired = step(
      machines,
      emptyWorld(false),
      Input.ProviderAcquire(),
      envAt(400),
    ).world;

    expect(alarmDrift(inertAcquired)).toEqual([]);

    const inertReleased = step(
      machines,
      inertAcquired,
      Input.ProviderRelease({ graceMs: 0 }),
      envAt(400),
    ).world;

    expect(hasProviderGrace(inertReleased)).toBe(false);
    expect(Option.isNone(inertReleased.wake)).toBe(true);
    expect(alarmDrift(inertReleased)).toEqual([]);
    const inertAfterTick = step(machines, inertReleased, Input.Tick(), envAt(400)).world;
    expect(Life.$is("Inert")(inertAfterTick.life)).toBe(true);
    expect(alarmDrift(inertAfterTick)).toEqual([]);

    const inertBooting = step(machines, inertAfterTick, Input.Start(), envAt(400)).world;
    expect(Life.$is("Booting")(inertBooting.life)).toBe(true);

    const inertBooted = step(
      machines,
      inertBooting,
      Input.Boot({
        stored: Stored.Loaded({ records: new Map() }),
        inactive: new Set(),
        hydrations: [],
      }),
      envAt(400),
    ).world;

    expect(hasProviderGrace(inertBooted)).toBe(true);
    expect(inertBooted.wake).toEqual(Option.some(400));
    expect(alarmDrift(inertBooted)).toEqual([]);
    const inertBootedDisposed = step(machines, inertBooted, Input.Tick(), envAt(400)).world;
    expect(Life.$is("Disposed")(inertBootedDisposed.life)).toBe(true);
    expect(alarmDrift(inertBootedDisposed)).toEqual([]);

    // Booting: Release before Boot has no alarm until Boot opens, then arms ProviderGrace cleanly.
    const bootingPreTick = step(machines, emptyWorld(false), Input.Start(), envAt(500)).world;
    expect(Life.$is("Booting")(bootingPreTick.life)).toBe(true);

    const bootRelPreTick = step(
      machines,
      step(machines, bootingPreTick, Input.ProviderAcquire(), envAt(500)).world,
      Input.ProviderRelease({ graceMs: 0 }),
      envAt(500),
    ).world;

    expect(hasProviderGrace(bootRelPreTick)).toBe(false);
    expect(Option.isNone(bootRelPreTick.wake)).toBe(true);
    expect(alarmDrift(bootRelPreTick)).toEqual([]);
    const bootPreTickDropped = step(machines, bootRelPreTick, Input.Tick(), envAt(500)).world;
    expect(Life.$is("Booting")(bootPreTickDropped.life)).toBe(true);
    expect(alarmDrift(bootPreTickDropped)).toEqual([]);

    const bootOpened = step(
      machines,
      bootPreTickDropped,
      Input.Boot({
        stored: Stored.Loaded({ records: new Map() }),
        inactive: new Set(),
        hydrations: [],
      }),
      envAt(600),
    ).world;

    expect(hasProviderGrace(bootOpened)).toBe(true);
    expect(bootOpened.wake).toEqual(Option.some(500));
    expect(alarmDrift(bootOpened)).toEqual([]);

    const bootExpired = step(machines, bootOpened, Input.Tick(), envAt(600)).world;
    expect(Life.$is("Disposed")(bootExpired.life)).toBe(true);
    expect(alarmDrift(bootExpired)).toEqual([]);

    // BootFailed clears any deferred dueAt so alarmDrift remains clean.
    const bootingForFail = step(machines, emptyWorld(false), Input.Start(), envAt(500)).world;

    const bootRelBeforeFail = step(
      machines,
      step(machines, bootingForFail, Input.ProviderAcquire(), envAt(500)).world,
      Input.ProviderRelease({ graceMs: 5000 }),
      envAt(500),
    ).world;

    expect(hasProviderGrace(bootRelBeforeFail)).toBe(false);
    expect(alarmDrift(bootRelBeforeFail)).toEqual([]);
    const bootFailed = step(machines, bootRelBeforeFail, Input.BootFailed(), envAt(600)).world;
    expect(Life.$is("Failed")(bootFailed.life)).toBe(true);
    expect(hasProviderGrace(bootFailed)).toBe(false);
    expect(Option.isNone(bootFailed.wake)).toBe(true);
    expect(alarmDrift(bootFailed)).toEqual([]);

    // Inert -> Acquire -> Release(0ms) -> Acquire keeps open across Start -> Boot -> Tick.
    const inertAcqKeep = step(
      machines,
      emptyWorld(false),
      Input.ProviderAcquire(),
      envAt(400),
    ).world;

    const inertRelKeep = step(
      machines,
      inertAcqKeep,
      Input.ProviderRelease({ graceMs: 0 }),
      envAt(400),
    ).world;

    const inertReacquired = step(machines, inertRelKeep, Input.ProviderAcquire(), envAt(400)).world;
    expect(hasProviderGrace(inertReacquired)).toBe(false);
    expect(alarmDrift(inertReacquired)).toEqual([]);
    const started = step(machines, inertReacquired, Input.Start(), envAt(500)).world;

    const booted = step(
      machines,
      started,
      Input.Boot({
        stored: Stored.Loaded({ records: new Map() }),
        inactive: new Set(),
        hydrations: [],
      }),
      envAt(500),
    ).world;

    const bootedTick = step(machines, booted, Input.Tick(), envAt(1000)).world;
    expect(Life.$is("Open")(bootedTick.life)).toBe(true);
    expect(hasProviderGrace(bootedTick)).toBe(false);
    expect(alarmDrift(bootedTick)).toEqual([]);

    // Drop provider.uses from 1 -> 0 before acquiring twice to exercise providerUses: 2 -> 1 -> 0 cleanly.
    const releasedToZero = step(
      machines,
      bootedTick,
      Input.ProviderRelease({ graceMs: 0 }),
      envAt(1000),
    ).world;

    expect(hasProviderGrace(releasedToZero)).toBe(true);
    expect(alarmDrift(releasedToZero)).toEqual([]);

    // Underflow: another ProviderRelease at uses=0 keeps uses=0 cleanly with zero drift.
    const underflow = step(
      machines,
      releasedToZero,
      Input.ProviderRelease({ graceMs: 100 }),
      envAt(1000),
    ).world;

    expect(underflow.provider.uses).toBe(0);
    expect(alarmDrift(underflow)).toEqual([]);

    // Two Providers sharing one Runtime (providerUses: 2 -> 1 -> 0): first Release keeps Open; second arms ProviderGrace.
    const twoAcquires = step(
      machines,
      step(machines, underflow, Input.ProviderAcquire(), envAt(1000)).world,
      Input.ProviderAcquire(),
      envAt(1000),
    ).world;

    expect(hasProviderGrace(twoAcquires)).toBe(false);
    expect(alarmDrift(twoAcquires)).toEqual([]);

    const firstReleased = step(
      machines,
      twoAcquires,
      Input.ProviderRelease({ graceMs: 0 }),
      envAt(1000),
    ).world;

    expect(hasProviderGrace(firstReleased)).toBe(false);
    expect(alarmDrift(firstReleased)).toEqual([]);
    const stillOpenPastZero = step(machines, firstReleased, Input.Tick(), envAt(1001)).world;
    expect(Life.$is("Open")(stillOpenPastZero.life)).toBe(true);
    expect(alarmDrift(stillOpenPastZero)).toEqual([]);

    const secondReleased = step(
      machines,
      stillOpenPastZero,
      Input.ProviderRelease({ graceMs: 0 }),
      envAt(1001),
    ).world;

    expect(hasProviderGrace(secondReleased)).toBe(true);
    expect(alarmDrift(secondReleased)).toEqual([]);

    // Open -> Acquire before Tick cancels ProviderGrace; Open survives past original deadline.
    const reacquiredBeforeTick = step(
      machines,
      secondReleased,
      Input.ProviderAcquire(),
      envAt(1001),
    ).world;

    expect(hasProviderGrace(reacquiredBeforeTick)).toBe(false);
    expect(alarmDrift(reacquiredBeforeTick)).toEqual([]);

    const afterTickKept = step(machines, reacquiredBeforeTick, Input.Tick(), envAt(1002)).world;
    expect(Life.$is("Open")(afterTickKept.life)).toBe(true);
    expect(alarmDrift(afterTickKept)).toEqual([]);

    // Disposing and Stopped: ProviderAcquire / ProviderRelease drop safely with zero alarmDrift.
    const boundKey = alarmKey(Alarm.Bound());
    const boundAt = 1002 + Duration.toMillis(RuntimeDefaults.disposalBound);

    const disposingWorld: World = {
      ...afterTickKept,
      life: Life.Disposing({ awaiting: Option.none() }),
      wake: Option.some(boundAt),
      alarms: new Map([...afterTickKept.alarms, [boundKey, { alarm: Alarm.Bound(), at: boundAt }]]),
    };

    const releasingWhileDisposing = step(
      machines,
      disposingWorld,
      Input.ProviderRelease({ graceMs: 0 }),
      envAt(1002),
    ).world;

    expect(Life.$is("Disposing")(releasingWhileDisposing.life)).toBe(true);
    expect(hasProviderGrace(releasingWhileDisposing)).toBe(false);
    expect(alarmDrift(releasingWhileDisposing)).toEqual([]);

    const stoppedWorld: World = { ...afterTickKept, life: Life.Stopped() };

    const releasingWhileStopped = step(
      machines,
      stoppedWorld,
      Input.ProviderRelease({ graceMs: 0 }),
      envAt(1002),
    ).world;

    expect(Life.$is("Stopped")(releasingWhileStopped.life)).toBe(true);
    expect(hasProviderGrace(releasingWhileStopped)).toBe(false);
    expect(alarmDrift(releasingWhileStopped)).toEqual([]);

    // Open: grace=freeGrace keeps Open before deadline and Disposes at deadline.
    const defaultMs = Duration.toMillis(RuntimeDefaults.freeGrace);

    const releasedDefault = step(
      machines,
      afterTickKept,
      Input.ProviderRelease({ graceMs: defaultMs }),
      envAt(1002),
    ).world;

    expect(hasProviderGrace(releasedDefault)).toBe(true);
    expect(alarmDrift(releasedDefault)).toEqual([]);

    const beforeDeadline = step(
      machines,
      releasedDefault,
      Input.Tick(),
      envAt(1002 + defaultMs - 1),
    ).world;

    expect(Life.$is("Open")(beforeDeadline.life)).toBe(true);
    expect(alarmDrift(beforeDeadline)).toEqual([]);

    const atDeadline = step(machines, beforeDeadline, Input.Tick(), envAt(1002 + defaultMs)).world;
    expect(Life.$is("Disposed")(atDeadline.life)).toBe(true);
    expect(alarmDrift(atDeadline)).toEqual([]);
    expect(hasProviderGrace(atDeadline)).toBe(false);

    // Disposed: ProviderRelease does not re-arm ProviderGrace.
    const afterDisposedRelease = step(
      machines,
      atDeadline,
      Input.ProviderRelease({ graceMs: 0 }),
      envAt(1003 + defaultMs),
    ).world;

    expect(Life.$is("Disposed")(afterDisposedRelease.life)).toBe(true);
    expect(alarmDrift(afterDisposedRelease)).toEqual([]);
    expect(hasProviderGrace(afterDisposedRelease)).toBe(false);
  });
});
