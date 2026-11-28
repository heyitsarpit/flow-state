import { Effect, Layer, Option, Schema, Stream } from "effect";
import * as React from "react";
import { act } from "react";
import { describe, expect, it } from "vite-plus/test";
import { GRACE_WAIT_MS, pauseMs, renderInDom } from "../react/dom.ts";

// A held lane handed to another actor (EntityStore `retargetHeldLane`, I2, T3; `RecordQueueTable`
// Held rows; `MarkTable` Held). The handover is driven the way it happens: a local actor whose write
// ended unknown unmounts and ends by grace, and the oldest live local actor with the same machine and
// input adopts its Held lane (React O2, O3, as `tests/react/react-adoption.test.ts` drives it). The
// expected results are the Spec's: the claim and the mark move to the adopter atomically, the record
// stays uncertain across the handover, and the adopter's own retry succeeding ends the mark.

describe("a held lane handed to another actor (EntityStore retargetHeldLane, T3)", () => {
  it("EntityStore retargetHeldLane, I2, T3: the adopter's retry succeeding ends the mark the ended actor's write left; until then the record stays uncertain", async () => {
    const { app, definition, Flow, machine, runtimeSetup } = await import("../../src/index.ts");
    const { FlowProvider, useActor, useView } = await import("../../src/react/index.ts");
    const { Account, Ledger, Silent } = await import("./ledger.ts");
    const { LedgerApi, LedgerFeedApi } = await import("./ledger-records.ts");

    let shouldLose = true;

    const Edit = definition({
      id: "Ledger/Edit",
      states: ["OPEN"],
      events: { Look: {}, Adjust: { by: Schema.Number }, Retry: {} },
      internalEvents: { Unsure: Flow.uncertain({}) },
      memory: { account: Flow.input(Schema.String) },
      operations: ({ E }) => ({
        Ledger: Ledger.outcomes({
          account: { value: Flow.ignore, failure: { Missing: Flow.ignore, Silent: Flow.ignore } },
          adjust: { success: Flow.ignore, failure: { Refused: Flow.ignore }, unknown: E.Unsure },
        }),
      }),
    });

    const EditMachine = machine(Edit, ({ S, O }) => ({
      default: S.OPEN,
      on: {
        Look: { actions: [O.Ledger.account.lookup(({ memory }) => ({ id: memory.account }))] },
        Adjust: {
          actions: [
            O.Ledger.adjust.commit(({ memory, event }) => ({
              account: memory.account,
              by: event.by,
            })),
          ],
        },
        Retry: { actions: [O.Ledger.adjust.retry(({ memory }) => ({ account: memory.account }))] },
      },
    }));

    // The domain binds its feed too; nothing here subscribes it.
    const quietFeed = Layer.succeed(
      LedgerFeedApi,
      LedgerFeedApi.of({ feed: () => Stream.never, catchUp: () => Effect.never }),
    );

    const setup = runtimeSetup({
      app: app({ id: "ledger-handover", machines: { edits: EditMachine } }),
      services: Layer.merge(
        quietFeed,
        Layer.succeed(
          LedgerApi,
          LedgerApi.of({
            account: ({ id }) =>
              Effect.succeed({ id, branch: "north", owner: "ana", balance: 100, version: 1 }),
            adjust: ({ account, by }) =>
              shouldLose
                ? Effect.fail(new Silent())
                : Effect.succeed({
                    id: account,
                    branch: "north",
                    owner: "ana",
                    balance: 100 + by,
                    version: 2,
                  }),
            branch: () => Effect.succeed([]),
            tag: ({ id }) => Effect.succeed({ id, label: "" }),
            ranked: () => Effect.succeed([]),
            transfer: () => Effect.succeed([]),
            relabel: ({ tag, label }) => Effect.succeed({ id: tag, label }),
            closeAccount: () => Effect.succeed({ version: 2 }),
          }),
        ),
      ),
    });

    const handles: Record<
      string,
      | { readonly look: () => void; readonly adjust: () => void; readonly retry: () => void }
      | undefined
    > = {};

    const Slot = ({ slot }: { readonly slot: "first" | "second" }) => {
      const actor = useActor(EditMachine, { input: { account: "a" } });
      handles[slot] = {
        look: () => actor.send(Edit.E.Look()),
        adjust: () => actor.send(Edit.E.Adjust({ by: 5 })),
        retry: () => actor.send(Edit.E.Retry()),
      };

      const record = useView(actor, (s) =>
        Option.match(Option.fromUndefinedOr(Account.get(s, { id: "a" })), {
          onNone: () => "absent",
          onSome: (view) => ("uncertain" in view && view.uncertain ? "uncertain" : "settled"),
        }),
      );

      // Whose lane holds the write: the slot's own lane on account "a", as the handle reads it.
      const lane = useView(actor, (s) =>
        Option.match(Edit.O.Ledger.adjust.get(s.operations, { account: "a" }), {
          onNone: () => "none",
          onSome: (row) => (row.uncertain ? "held" : "idle"),
        }),
      );

      return React.createElement("span", { "data-slot": slot, "data-lane": lane }, record);
    };

    const Host = ({ showFirst }: { readonly showFirst: boolean }) =>
      React.createElement(
        FlowProvider,
        { setup },
        showFirst ? React.createElement(Slot, { slot: "first" }) : null,
        React.createElement(Slot, { slot: "second" }),
      );

    const mounted = await renderInDom(React.createElement(Host, { showFirst: true }));

    const shownIn = (slot: string) =>
      mounted.container.querySelector(`[data-slot="${slot}"]`)?.textContent;

    const laneOf = (slot: string) =>
      mounted.container.querySelector(`[data-slot="${slot}"]`)?.getAttribute("data-lane");

    try {
      await act(async () => {
        handles.first?.look();
        await pauseMs(20);
        handles.first?.adjust();
        await pauseMs(20);
      });

      expect(shownIn("second")).toBe("uncertain");
      expect(laneOf("first")).toBe("held");
      expect(laneOf("second")).toBe("none");

      await mounted.rerender(React.createElement(Host, { showFirst: false }));
      await act(async () => {
        await pauseMs(GRACE_WAIT_MS);
      });

      // The ended actor's Held lane, its claim and its mark now belong to the second actor.
      expect(laneOf("second")).toBe("held");
      expect(shownIn("second")).toBe("uncertain");

      shouldLose = false;
      await act(async () => {
        handles.second?.retry();
        await pauseMs(30);
      });

      // The lane drops once its queue is empty, so the handle reads no lane: not held.
      expect(shownIn("second")).toBe("settled");
      expect(laneOf("second")).not.toBe("held");
    } finally {
      await mounted.unmount();
    }
  });
});
