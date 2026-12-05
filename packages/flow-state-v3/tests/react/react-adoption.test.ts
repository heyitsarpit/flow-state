import { Deferred, Effect, Layer, Option } from "effect";
import * as React from "react";
import { act } from "react";
import { describe, expect, it } from "vite-plus/test";
import type { Evidence } from "../../src/host/inspect.ts";
import { onEvidence } from "../../src/host/internals.ts";
import * as Internals from "../../src/host/internals.ts";
import { Story } from "../../src/host/testing/index.ts";
import { app, type LocalActor, RuntimeDefaults, runtimeSetup } from "../../src/index.ts";
import { FlowProvider, useActor, useView } from "../../src/react/index.ts";
import { GRACE_WAIT_MS, pauseMs, renderInDom } from "./dom.ts";
import {
  CardSave,
  CardSaveMachine,
  SaveApi,
  SaveFake,
  SaveNoResponse,
  SaveServer,
} from "./local-save.ts";

describe("local identity lane adoption oldest-first (React O2, O3)", () => {
  it("React O2, O3: inFlight clears Alarm.Grace so an unmounted predecessor finishes its own work across freeGrace without being stolen", async () => {
    const gate = Deferred.makeUnsafe<void>();

    const setup = runtimeSetup({
      app: app({ id: "local-inflight-kept", machines: { cardSave: CardSaveMachine } }),
      services: Layer.succeed(SaveApi, SaveApi.of({ save: () => Deferred.await(gate) })),
    });

    const rt = setup.construct();
    const events: Array<Evidence> = [];
    const detachInspector = onEvidence(rt, (e) => void events.push(e));
    await Effect.runPromise(rt.ready());

    const sharedInput = { card: "c1" } as const;

    const seen = {
      first: new Array<string>(),
      second: new Array<string>(),
      third: new Array<string>(),
    };

    let firstHandle: LocalActor<typeof CardSave> | undefined;

    const Slot = ({ slot }: { readonly slot: "first" | "second" | "third" }) => {
      const actor = useActor(CardSaveMachine, { input: sharedInput });

      if (slot === "first") firstHandle = actor;

      React.useEffect(
        () =>
          actor.onEmit({
            Saved: ({ card }: { card: string }) => void seen[slot].push(`Saved:${card}`),
          }),
        [actor, slot],
      );

      const uncertain = useView(actor, (s) =>
        Option.exists(CardSave.O.save.get(s.operations, sharedInput), (r) => r.uncertain),
      );

      return React.createElement("span", {
        "data-slot": slot,
        "data-uncertain": String(uncertain),
      });
    };

    const HostView = ({
      showFirst,
      showThird,
    }: {
      readonly showFirst: boolean;
      readonly showThird: boolean;
    }) =>
      React.createElement(
        FlowProvider,
        { runtime: rt },
        showFirst ? React.createElement(Slot, { slot: "first" }) : null,
        React.createElement(Slot, { slot: "second" }),
        showThird ? React.createElement(Slot, { slot: "third" }) : null,
      );

    const mounted = await renderInDom(
      React.createElement(HostView, { showFirst: true, showThird: false }),
    );

    try {
      await act(async () => {
        firstHandle?.send(CardSave.E.Save());
      });
      await mounted.rerender(React.createElement(HostView, { showFirst: false, showThird: true }));

      // Past freeGrace while write is still on wire: isInFlight clears Grace, so first stays alive.
      await act(async () => {
        await pauseMs(GRACE_WAIT_MS);
      });
      const finishedWhileInFlight = events.filter(Internals.Evidence.$is("Finished"));
      expect(finishedWhileInFlight).toEqual([]);
      expect(
        mounted.container.querySelector('[data-slot="second"]')?.getAttribute("data-uncertain"),
      ).toBe("false");

      await act(async () => {
        Deferred.doneUnsafe(gate, Effect.void);
        await pauseMs(30);
      });

      const savedEmits = events.filter(
        (e) => Internals.Evidence.$is("Emitted")(e) && e.name === "Saved",
      );

      expect(savedEmits).toHaveLength(1);
      const ownerName = savedEmits[0]?._tag === "Emitted" ? savedEmits[0].actor.name : "";
      expect(ownerName.startsWith("~")).toBe(true);
      expect(seen.second).toEqual([]);
      expect(seen.third).toEqual([]);

      // Now that inFlight settled and first is still unmounted, freeGrace finishes first.
      await act(async () => {
        await pauseMs(GRACE_WAIT_MS);
      });

      const finishedAfterSettle = events.filter(
        (e) => Internals.Evidence.$is("Finished")(e) && e.actor.name === ownerName,
      );

      expect(finishedAfterSettle).toHaveLength(1);
    } finally {
      detachInspector.dispose();
      await mounted.unmount();
      await Effect.runPromise(rt.dispose());
    }
  });

  it("React O2, O3: when predecessor hits NoResponse (Phase.Held, !isInFlight) and ends on freeGrace, oldest live matching sibling adopts Held and finishes Retry", async () => {
    let shouldLose = true;

    const setup = runtimeSetup({
      app: app({ id: "local-held-adopt-oldest", machines: { cardSave: CardSaveMachine } }),
      services: Layer.succeed(
        SaveApi,
        SaveApi.of({
          save: () => (shouldLose ? Effect.fail(new SaveNoResponse()) : Effect.void),
        }),
      ),
    });

    const sharedInput = { card: "c1" } as const;

    const seen = {
      first: new Array<string>(),
      second: new Array<string>(),
      third: new Array<string>(),
    };

    const handles: Record<string, LocalActor<typeof CardSave> | undefined> = {};

    const Slot = ({ slot }: { readonly slot: "first" | "second" | "third" }) => {
      const actor = useActor(CardSaveMachine, { input: sharedInput });
      handles[slot] = actor;

      React.useEffect(
        () =>
          actor.onEmit({
            Saved: ({ card }: { card: string }) => void seen[slot].push(`Saved:${card}`),
            Unsure: ({ card }: { card: string }) => void seen[slot].push(`Unsure:${card}`),
          }),
        [actor, slot],
      );

      const op = useView(actor, (s) =>
        Option.match(CardSave.O.save.get(s.operations, sharedInput), {
          onNone: () => "Idle",
          onSome: (r) => {
            if (r.uncertain) return "Uncertain";

            if (r.pending) return "Pending";

            return "Done";
          },
        }),
      );

      return React.createElement("span", { "data-slot": slot, "data-op": op }, op);
    };

    const HostView = ({
      showFirst,
      showThird,
    }: {
      readonly showFirst: boolean;
      readonly showThird: boolean;
    }) =>
      React.createElement(
        FlowProvider,
        { setup },
        showFirst ? React.createElement(Slot, { slot: "first" }) : null,
        React.createElement(Slot, { slot: "second" }),
        showThird ? React.createElement(Slot, { slot: "third" }) : null,
      );

    const mounted = await renderInDom(
      React.createElement(HostView, { showFirst: true, showThird: false }),
    );

    try {
      await act(async () => {
        handles.first?.send(CardSave.E.Save());
        await pauseMs(20);
      });
      expect(seen.first).toEqual(["Unsure:c1"]);

      await mounted.rerender(React.createElement(HostView, { showFirst: false, showThird: true }));
      await act(async () => {
        await pauseMs(GRACE_WAIT_MS);
      });

      // first ended via Grace (!isInFlight on Held): oldest live matching sibling (second) adopts Held; third stays Idle.
      expect(mounted.container.querySelector('[data-slot="second"]')?.textContent).toBe(
        "Uncertain",
      );
      expect(mounted.container.querySelector('[data-slot="third"]')?.textContent).toBe("Idle");

      shouldLose = false;
      await act(async () => {
        handles.second?.send(CardSave.E.Retry());
        await pauseMs(30);
      });

      expect(seen.second).toEqual(["Saved:c1"]);
      expect(seen.third).toEqual([]);
    } finally {
      await mounted.unmount();
    }
  });

  it("React O2, O3 (wrong-ending check): remounting with equal (machine, input) adopts ended predecessor's Held lane, while unequal input stays Idle", async () => {
    let shouldLose = true;

    const setup = runtimeSetup({
      app: app({ id: "local-held-remount", machines: { cardSave: CardSaveMachine } }),
      services: Layer.succeed(
        SaveApi,
        SaveApi.of({
          save: () => (shouldLose ? Effect.fail(new SaveNoResponse()) : Effect.void),
        }),
      ),
    });

    const sameInput = { card: "c1" } as const;
    const otherInput = { card: "other" } as const;
    const seen = { remounted: new Array<string>(), other: new Array<string>() };
    const handles: Record<string, LocalActor<typeof CardSave> | undefined> = {};

    const Slot = ({
      phase,
      cardInput,
      bucket,
    }: {
      readonly phase: string;
      readonly cardInput: typeof CardSave.Input.Type;
      readonly bucket: "first" | "remounted" | "other";
    }) => {
      const actor = useActor(CardSaveMachine, { input: cardInput });
      handles[bucket] = actor;

      React.useEffect(
        () =>
          actor.onEmit({
            Saved: ({ card }: { card: string }) => {
              if (bucket !== "first") seen[bucket].push(`Saved:${card}`);
            },
          }),
        [actor, bucket],
      );

      const op = useView(actor, (s) =>
        Option.match(CardSave.O.save.get(s.operations, cardInput), {
          onNone: () => "Idle",
          onSome: (r) => (r.uncertain ? "Uncertain" : "Other"),
        }),
      );

      return React.createElement("span", { "data-phase": phase, "data-op": op }, op);
    };

    const mounted = await renderInDom(
      React.createElement(
        FlowProvider,
        { setup },
        React.createElement(Slot, { phase: "first", cardInput: sameInput, bucket: "first" }),
        React.createElement(Slot, { phase: "other", cardInput: otherInput, bucket: "other" }),
      ),
    );

    try {
      await act(async () => {
        handles.first?.send(CardSave.E.Save());
        await pauseMs(20);
      });

      await mounted.rerender(
        React.createElement(
          FlowProvider,
          { setup },
          React.createElement(Slot, { phase: "other", cardInput: otherInput, bucket: "other" }),
        ),
      );
      await act(async () => {
        await pauseMs(GRACE_WAIT_MS);
      });
      expect(mounted.container.querySelector('[data-phase="other"]')?.textContent).toBe("Idle");

      await mounted.rerender(
        React.createElement(
          FlowProvider,
          { setup },
          React.createElement(Slot, {
            phase: "remounted",
            cardInput: sameInput,
            bucket: "remounted",
          }),
          React.createElement(Slot, { phase: "other", cardInput: otherInput, bucket: "other" }),
        ),
      );

      expect(mounted.container.querySelector('[data-phase="remounted"]')?.textContent).toBe(
        "Uncertain",
      );
      expect(mounted.container.querySelector('[data-phase="other"]')?.textContent).toBe("Idle");

      shouldLose = false;
      await act(async () => {
        handles.remounted?.send(CardSave.E.Retry());
        await pauseMs(30);
      });

      expect(seen.remounted).toEqual(["Saved:c1"]);
      expect(seen.other).toEqual([]);
    } finally {
      await mounted.unmount();
    }
  });

  // Story of the wrong ending: oldest live local incarnation matching (machine, input) adopts the
  // unbound Held lane after its predecessor ends on freeGrace; wrong ending: newest ~3 or unequal
  // ~4 (or nobody) adopts it, or freeGrace prematurely ends an in-flight local incarnation.
  it("React O2, O3 (Story of the wrong ending): local identity Held lane moves oldest-first across matching incarnations, never to newest or unequal input", async () => {
    const saveSetup = runtimeSetup({
      app: app({ id: "story-local-oldest", machines: { cardSave: CardSaveMachine } }),
      services: Layer.succeed(SaveApi, SaveApi.of({ save: () => Effect.void })),
    });

    const baseStory = Story.app(saveSetup, {
      id: "react/local-oldest-first",
      fixtures: [SaveFake],
      runRules: [],
    });

    const first = { machine: CardSave.id, name: "~1" } as const;
    const second = { machine: CardSave.id, name: "~2" } as const;
    const third = { machine: CardSave.id, name: "~3" } as const;
    const other = { machine: CardSave.id, name: "~4" } as const;

    const steps = [
      Internals.StepData.create({
        machine: CardSave.id,
        input: { card: "c1" },
        props: {},
        remade: false,
      }),
      Internals.StepData.create({
        machine: CardSave.id,
        input: { card: "c1" },
        props: {},
        remade: false,
      }),
      Internals.StepData.create({
        machine: CardSave.id,
        input: { card: "c1" },
        props: {},
        remade: false,
      }),
      Internals.StepData.create({
        machine: CardSave.id,
        input: { card: "other" },
        props: {},
        remade: false,
      }),
      Internals.StepData.world({ words: [SaveServer.save.drop({ at: "response" })] }),
      Internals.StepData.send({ actor: first, event: CardSave.E.Save() }),
      Internals.StepData.detach({ actor: first }),
      Internals.StepData.advance({ duration: RuntimeDefaults.freeGrace }),
      Internals.StepData.checkpoint({ name: "adopted" }),
      // Wrong-ending probes: Retry on newest ~3 or unequal ~4 never adopts Held or emits Saved.
      Internals.StepData.send({ actor: third, event: CardSave.E.Retry() }),
      Internals.StepData.emits({ actor: third, emits: [] }),
      Internals.StepData.send({ actor: other, event: CardSave.E.Retry() }),
      Internals.StepData.emits({ actor: other, emits: [] }),
      Internals.StepData.send({ actor: second, event: CardSave.E.Retry() }),
      Internals.StepData.emits({
        actor: second,
        emits: [{ name: "Saved", payload: { card: "c1" }, address: "" }],
      }),
    ];

    const run = await baseStory.run({ steps });

    const heldLanes =
      run.checkpoints.adopted?.inspection.lanes.filter((l) => l.state === "Held") ?? [];

    expect(heldLanes.map((l) => l.actor)).toEqual([Internals.actorKey(second)]);
  });

  it("React O2, O3 (Story): inFlight clears Alarm.Grace across freeGrace and finishes on first without stealing", async () => {
    const saveSetup = runtimeSetup({
      app: app({ id: "story-local-inflight", machines: { cardSave: CardSaveMachine } }),
      services: Layer.succeed(SaveApi, SaveApi.of({ save: () => Effect.void })),
    });

    const baseStory = Story.app(saveSetup, {
      id: "react/local-inflight",
      fixtures: [SaveFake],
      runRules: [],
    });

    const first = { machine: CardSave.id, name: "~1" } as const;
    const second = { machine: CardSave.id, name: "~2" } as const;

    const steps = [
      Internals.StepData.create({
        machine: CardSave.id,
        input: { card: "c1" },
        props: {},
        remade: false,
      }),
      Internals.StepData.create({
        machine: CardSave.id,
        input: { card: "c1" },
        props: {},
        remade: false,
      }),
      Internals.StepData.world({ words: [SaveServer.save.hold()] }),
      Internals.StepData.send({ actor: first, event: CardSave.E.Save() }),
      Internals.StepData.detach({ actor: first }),
      Internals.StepData.advance({ duration: RuntimeDefaults.freeGrace }),
      Internals.StepData.checkpoint({ name: "stillInFlight" }),
      Internals.StepData.world({ words: [SaveServer.save.release()] }),
      Internals.StepData.emits({
        actor: first,
        emits: [{ name: "Saved", payload: { card: "c1" }, address: "" }],
      }),
      Internals.StepData.emits({ actor: second, emits: [] }),
      Internals.StepData.advance({ duration: RuntimeDefaults.freeGrace }),
      Internals.StepData.checkpoint({ name: "endedAfterSettle" }),
    ];

    const run = await baseStory.run({ steps });
    expect(
      run.checkpoints.stillInFlight?.inspection.lanes.filter(
        (l) => l.actor === Internals.actorKey(first),
      ),
    ).toHaveLength(1);
    expect(
      run.checkpoints.endedAfterSettle?.inspection.actors.some(
        (a) => a.actor === Internals.actorKey(first),
      ),
    ).toBe(false);
    expect(
      run.evidence.some(
        (e) =>
          Internals.Evidence.$is("Finished")(e) &&
          Internals.actorKey(e.actor) === Internals.actorKey(first),
      ),
    ).toBe(true);
  });
});
