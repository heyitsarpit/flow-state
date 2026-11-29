import type * as React from "react";
import { Schema } from "effect";
import { describe, expectTypeOf, it } from "vite-plus/test";
import { mailSearch, rowMenu } from "../../fixtures/session/mail-app.ts";
import { MailSearch } from "../../fixtures/session/machines/mail-search.ts";
import { RowMenu } from "../../fixtures/session/machines/row-menu.ts";
import { Badge } from "../../fixtures/session/machines/badge.ts";
import { mailArchive } from "../../fixtures/session/stories/mail.ts";
import { signIn } from "../../fixtures/session/operations/writes.ts";
import { threeDSecureAlone } from "../../fixtures/shop/stories/fragments.ts";
import * as TestingRoute from "../../src/host/testing/index.ts";
import type { StoryRun } from "../../src/host/testing/index.ts";
import * as RootRoute from "../../src/index.ts";
import { type Actor, definition, Flow } from "../../src/index.ts";
import * as ReactRoute from "../../src/react/index.ts";
import { queryOf } from "../pending/presentation/mail-dom.ts";
import * as Root from "../pending/presentation/root.ts";
import { connect, type Origin, type Surface } from "../pending/presentation/root.ts";
import * as ProposedReact from "../pending/presentation/react.ts";
import { handle } from "../pending/presentation/react.ts";
import * as Testing from "../pending/presentation/testing.ts";
import { definePresentation, observe, play } from "../pending/presentation/testing.ts";

// Presentation's public words, pinned two-sided against the proposed signatures in
// tests/pending/presentation (Presentation R1-R14; PT7). The limit pins flip when the build lands;
// the build then points these imports at the routes and deletes tests/pending/presentation.

declare const search: Actor<typeof MailSearch>;
declare const menu: Actor<typeof RowMenu>;
declare const surface: Surface;
declare const form: HTMLFormElement;
declare const input: HTMLInputElement;
declare const root: HTMLElement;
declare const run: StoryRun<"a">;

type Spread = ProposedReact.Spread<HTMLElement>;

describe("Presentation types", () => {
  it("Presentation R2: `.from` builds the event from the prop's own event, with no annotation", () => {
    expectTypeOf(
      handle(search, {
        onChange: MailSearch.E.QueryChanged.from((e) => ({ query: e.currentTarget.value })),
      }),
    ).toEqualTypeOf<Spread>();
    // @ts-expect-error Presentation R2 limit: a `.from` map that returns null to send nothing not built yet; delete when it types
    handle(search, { onChange: MailSearch.E.QueryChanged.from(() => null) });
    // @ts-expect-error Presentation R2: a `.from` returning fields that are not the event's
    handle(search, { onChange: MailSearch.E.QueryChanged.from(() => ({ q: "x" })) });
    // @ts-expect-error Presentation R2: a built event of another actor's definition
    handle(search, { onClick: RowMenu.E.Open.from(() => ({ itemId: "m-7" })) });
  });

  it("Presentation R1: rows take the actor's own fixed events, `{ send, also }` and the form's default element", () => {
    const QueryChanged = MailSearch.E.QueryChanged;
    const typed = (query: string) => ({ query });

    expectTypeOf(handle(menu, { onClick: RowMenu.E.Archive() })).toEqualTypeOf<Spread>();
    expectTypeOf(
      handle(search, {
        onChange: { also: (e) => expectTypeOf(e.currentTarget.value).toEqualTypeOf<string>() },
        onFocus: { also: () => undefined },
        onSubmit: MailSearch.E.Submitted.from((e) => ({ query: queryOf(e.currentTarget) })),
      }),
    ).toEqualTypeOf<Spread>();
    // @ts-expect-error Presentation R1 limit: the `{ send, also }` form's inferred event not built yet; delete when it types
    handle(search, { onChange: { send: QueryChanged.from((e) => typed(e.currentTarget.value)) } });
    // @ts-expect-error Presentation R1: a fixed event of another actor's definition
    handle(search, { onClick: RowMenu.E.Archive() });
    // @ts-expect-error Presentation R1: a key that is not a React handler prop
    handle(menu, { click: RowMenu.E.Archive() });
  });

  it("Presentation R3: declare takes one of the actor's events; callback takes its own constructors", () => {
    const onOpenChange: (
      open: boolean,
      details: { readonly reason: string; readonly event: Event },
    ) => void = handle.callback(
      menu,
      (open, details) =>
        open
          ? RowMenu.E.Open({ itemId: "m-7" })
          : RowMenu.E.Close({ itemId: "m-7", reason: details.reason }),
      { sends: [RowMenu.E.Open, RowMenu.E.Close], name: "onOpenChange" },
    );

    expectTypeOf(onOpenChange).toEqualTypeOf<
      (open: boolean, details: { readonly reason: string; readonly event: Event }) => void
    >();
    expectTypeOf(handle.declare(menu, RowMenu.E.Open({ itemId: "m-7" }))).toEqualTypeOf<Spread>();
    expectTypeOf(
      handle.callback(
        menu,
        (itemId: string, reason: string) => RowMenu.E.Close({ itemId, reason }),
        {
          sends: [RowMenu.E.Close],
        },
      ),
    ).toEqualTypeOf<(itemId: string, reason: string) => void>();
    // @ts-expect-error Presentation R3: declare with another actor's event
    handle.declare(menu, MailSearch.E.Submitted({ query: "x" }));
    // @ts-expect-error Presentation R3: a constructor of another definition in `sends`
    handle.callback(menu, () => null, { sends: [Badge.E.Ping] });
    // @ts-expect-error Presentation R3: an event outside `sends`
    handle.callback(menu, () => RowMenu.E.Archive(), { sends: [RowMenu.E.Close] });
    expectTypeOf(handle.skip).toEqualTypeOf<(e: React.SyntheticEvent | Event) => void>();
    expectTypeOf(handle.presenting).toEqualTypeOf<(e: React.SyntheticEvent | Event) => boolean>();
  });

  it("Presentation R4: the DOM forms use DOM event names", () => {
    const submitted = Root.handle(
      search,
      { submit: MailSearch.E.Submitted.from((e) => ({ query: queryOf(e.currentTarget) })) },
      { submit: (e) => e.preventDefault() },
    );

    const typed = Root.handle(search, {
      input: MailSearch.E.QueryChanged.from((e) => ({ query: e.currentTarget.value })),
    });

    expectTypeOf(connect.all(connect(form, submitted), connect(input, typed))).toEqualTypeOf<
      () => void
    >();
    expectTypeOf(Root.handle(menu, { click: RowMenu.E.Archive() })).toEqualTypeOf<
      Root.Connectable<HTMLElement>
    >();
    // @ts-expect-error Presentation R4: a React prop name on the DOM form
    Root.handle(menu, { onClick: RowMenu.E.Archive() });
  });

  it("Presentation R5, R7: Origin is ids and kinds; a Surface ensures a typed actor with its release", () => {
    expectTypeOf(surface.ensure(rowMenu).actor).toEqualTypeOf<Actor<typeof RowMenu>>();
    expectTypeOf(surface.ensure(rowMenu).release).toEqualTypeOf<() => void>();
    expectTypeOf(surface.ensure(mailSearch).actor).toEqualTypeOf<Actor<typeof MailSearch>>();
    expectTypeOf<Origin["input"]>().toEqualTypeOf<
      "mouse" | "touch" | "pen" | "keyboard" | "virtual" | "programmatic"
    >();
    // @ts-expect-error Presentation R7: ensure takes a ref, not a definition
    surface.ensure(RowMenu);
  });

  it("Presentation R9; Testing O9: scenes name the Story's checkpoints; a fragment-alone Story is refused", () => {
    const tour = definePresentation(mailArchive, {
      scenes: [{ at: "results", caption: "Search finds both" }, { at: "archived" }],
      pacing: { speed: 1, maxWait: "800 millis", minDwell: "120 millis" },
    });

    expectTypeOf(definePresentation(mailArchive, { scenes: [{ at: "results" }] })).toEqualTypeOf<
      Testing.Presentation<"inbox" | "results" | "menuOpen" | "archived">
    >();
    expectTypeOf(observe(surface).connections()).toEqualTypeOf<ReadonlyArray<Testing.Connection>>();
    expectTypeOf(play(tour, { root, mount: () => () => undefined })).toEqualTypeOf<{
      readonly stop: () => void;
    }>();
    // @ts-expect-error Testing O9: a scene naming a checkpoint the Story lacks
    definePresentation(mailArchive, { scenes: [{ at: "resultz" }] });
    // @ts-expect-error Testing O9: a fragment-alone Story is not playable
    definePresentation(threeDSecureAlone, { scenes: [{ at: "help" }] });
  });

  it("Presentation R8, R10: FlowProvider takes a surface; StoryPlayer takes a presentation or a run", () => {
    expectTypeOf(ProposedReact.FlowProvider).toBeCallableWith({ surface, children: null });
    expectTypeOf(Testing.StoryPlayer({ run })).toEqualTypeOf<React.ReactNode>();
    // @ts-expect-error Testing O9: StoryPlayer takes no event callbacks
    void Testing.StoryPlayer({ run, onSend: () => undefined });
  });

  it("Presentation R2: an ending refuses a mapping that may return null; it takes one that may not", () => {
    const ended = (D: { readonly id: string }) => D.id;

    const Ok = definition({
      id: "Types/Ok",
      states: ["A"],
      events: {},
      internalEvents: { Done: { user: Schema.String }, Unsure: Flow.uncertain({}) },
      operations: ({ E }) => ({
        signIn: signIn.outcomes({
          success: E.Done.from((p) => ({ user: p.user })),
          failure: { Refused: Flow.ignore },
          notSent: E.Done.from(() => ({ user: "" })),
          unknown: E.Unsure,
        }),
      }),
    });

    expectTypeOf(signIn.outcomes).toEqualTypeOf<typeof signIn.outcomes>();
    expectTypeOf(ended(Ok)).toEqualTypeOf<string>();
    definition({
      id: "Types/Null",
      states: ["A"],
      events: {},
      internalEvents: { Done: { user: Schema.String }, Unsure: Flow.uncertain({}) },
      operations: ({ E }) => ({
        signIn: signIn.outcomes({
          /* oxlint-disable flow-state/paired-refusals -- the same ending's exact positive is Ok's above */
          // @ts-expect-error Presentation R2: an ending slot refuses a mapping that may return null
          success: E.Done.from((p) => (p.user === "" ? null : { user: p.user })),
          /* oxlint-enable flow-state/paired-refusals */
          failure: { Refused: Flow.ignore },
          notSent: E.Done.from(() => ({ user: "" })),
          unknown: E.Unsure,
        }),
      }),
    });
  });

  it("Presentation R5: a definition marks an event field private, as it marks memory", () => {
    const P = Flow.private;
    const S = Schema.String;

    expectTypeOf(
      definition({ id: "T/E", states: ["A"], events: { E: { p: S } } }).E.E.Type,
    ).toEqualTypeOf<{
      readonly p: string;
    }>();
    // @ts-expect-error Presentation R5 limit: private event fields not built yet; delete when it types
    void definition({ id: "T/P", states: ["A"], events: { E: { p: P(S) } } });
  });

  it("the routes export the words (limit pins; Package O1 amended by the user's yes)", () => {
    expectTypeOf(connect.all).toEqualTypeOf<
      (...disconnects: ReadonlyArray<() => void>) => () => void
    >();
    /* oxlint-disable import/namespace -- the routes export these names once the build lands */
    // @ts-expect-error Presentation R1 limit: handle on flow-state/react not built yet; delete when it types
    expectTypeOf(ReactRoute.handle).toEqualTypeOf<typeof handle>();
    // @ts-expect-error Presentation R4 limit: handle on flow-state not built yet; delete when it types
    expectTypeOf(RootRoute.handle).toEqualTypeOf<typeof Root.handle>();
    // @ts-expect-error Presentation R4 limit: connect on flow-state not built yet; delete when it types
    expectTypeOf(RootRoute.connect).toEqualTypeOf<typeof connect>();
    // @ts-expect-error Presentation R6 limit: observe on flow-state/testing not built yet; delete when it types
    expectTypeOf(TestingRoute.observe).toEqualTypeOf<typeof observe>();
    // @ts-expect-error Testing O9 limit: definePresentation not built yet; delete when it types
    expectTypeOf(TestingRoute.definePresentation).toEqualTypeOf<typeof definePresentation>();
    // @ts-expect-error Presentation R10 limit: play not built yet; delete when it types
    expectTypeOf(TestingRoute.play).toEqualTypeOf<typeof play>();
    // @ts-expect-error Testing O9 limit: StoryPlayer not built yet; delete when it types
    expectTypeOf(TestingRoute.StoryPlayer).toEqualTypeOf<typeof Testing.StoryPlayer>();
    /* oxlint-enable import/namespace */
  });
});
