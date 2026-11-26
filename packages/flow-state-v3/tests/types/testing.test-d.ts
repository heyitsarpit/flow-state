import { describe, expectTypeOf, it } from "vite-plus/test";
import { rent } from "../../fixtures/transfers/app.ts";
import { StandingOrder } from "../../fixtures/transfers/machines/standing-order.ts";
import { Transfers } from "../../fixtures/transfers/machines/transfers.ts";
import { defineConfig, evidenceOf, publishedOf, turnsOf } from "../../src/host/testing/index.ts";
import type { Config, Cut, Silence, StoryRun } from "../../src/host/testing/index.ts";

declare const cut: Cut;
declare const run: StoryRun;

// A read is typed by the ref's definition (Stories, read(target)).
const order = cut.read(rent);

describe("Stories read(target), evidence by token", () => {
  it("each wrong line fails to compile beside its exact right one", () => {
    expectTypeOf(order?.memory.pausedUntil).toEqualTypeOf<Date | null | undefined>();
    expectTypeOf(order?.state).toEqualTypeOf<
      "DRAFT" | "CHECKING" | "SCHEDULED" | "PAUSED" | undefined
    >();
    expectTypeOf(publishedOf(run, rent)[0]?.memory.first).toEqualTypeOf<Date | null | undefined>();

    // @ts-expect-error a field the definition does not declare
    void order?.memory.pausedUntill;

    // @ts-expect-error a field the definition does not declare, by index
    void order?.memory["pausedUntill"];

    // @ts-expect-error a state the definition does not declare
    void (order?.state === "PAUSD");

    type StandingOrderId = (typeof StandingOrder)["id"] | undefined;

    const pausedMachine = turnsOf(run, StandingOrder.E.Pause)[0]?.actor.machine;

    // Evidence is selected by token: a misspelt token, a name string, and with `actor` another
    // definition's token fail to compile. Even on an erased `StoryRun`, the token's literal id stays.
    // @ts-expect-error Types R1: builds literalMachineId; delete when built
    expectTypeOf(pausedMachine).toEqualTypeOf<StandingOrderId>();
    expectTypeOf(pausedMachine).toEqualTypeOf<string | undefined>();
    expectTypeOf(
      turnsOf(run, StandingOrder.E.Pause, { actor: rent })[0]?.actor.machine,
    ).toEqualTypeOf<(typeof StandingOrder)["id"] | undefined>();
    expectTypeOf(
      evidenceOf(run, StandingOrder.E.Pause, { actor: rent })[0]?.actor.machine,
    ).toEqualTypeOf<(typeof StandingOrder)["id"] | undefined>();

    // @ts-expect-error a token the definition does not declare
    void turnsOf(run, StandingOrder.E.Pase);

    // @ts-expect-error an event name string is not a token
    void turnsOf(run, "Pause");

    // @ts-expect-error a token of another definition than the actor's
    void turnsOf(run, Transfers.E.Unsure, { actor: rent });

    // @ts-expect-error a token of another definition than the actor's
    void evidenceOf(run, Transfers.E.Unsure, { actor: rent });
  });
});

// The warnings a config silences (CommandLine O5, O6): each warning reason, by the ids it is
// silenced for. The option's name is provisional until the CLI's words are settled.
type Warned =
  | "FanOutNeverHandled"
  | "ExitUnreachable"
  | "CancelOnOwnedLane"
  | "SavedNeverKept"
  | "SharedTransaction";

// The warnings once the reachability and producer walk reports its three (CommandLine O5).
type Walked = Warned | "UnhandledEvent" | "StateUnreachable" | "EventNeverProduced";

describe("defineConfig's silence (CommandLine O5)", () => {
  it("silence names warning reasons only, each with its ids; an error reason or a typo is refused", () => {
    expectTypeOf<Silence>().toEqualTypeOf<{ readonly [R in Warned]?: ReadonlyArray<string> }>();
    expectTypeOf<Config["silence"]>().toEqualTypeOf<Silence>();

    expectTypeOf(
      defineConfig({ apps: [], silence: { SharedTransaction: ["Shop/charge"] } }),
    ).toEqualTypeOf<Config>();

    // @ts-expect-error an error's reason is never silenced
    void defineConfig({ apps: [], silence: { UnknownField: ["Shop/Pay"] } });

    // @ts-expect-error a reason Flow has not
    void defineConfig({ apps: [], silence: { SharedTransactions: ["Shop/charge"] } });

    // @ts-expect-error ids are names, not one name
    void defineConfig({ apps: [], silence: { SharedTransaction: "Shop/charge" } });
  });

  it("silence takes the walk's three warnings, each by machine id; the reaction row, an error, is refused", () => {
    // @ts-expect-error silence lacks the walk's warnings (CommandLine O5); delete this line when it types
    expectTypeOf<Silence>().toEqualTypeOf<{ readonly [R in Walked]?: ReadonlyArray<string> }>();

    expectTypeOf(
      // @ts-expect-error silence lacks UnhandledEvent (CommandLine O5); delete this line when it types
      defineConfig({ apps: [], silence: { UnhandledEvent: ["Search/ResultList"] } }),
    ).toEqualTypeOf<Config>();

    // @ts-expect-error an error's reason is never silenced: a reaction no state handles refuses its machine
    void defineConfig({ apps: [], silence: { ReactionUnhandled: ["Workspace/Dot"] } });
  });
});
