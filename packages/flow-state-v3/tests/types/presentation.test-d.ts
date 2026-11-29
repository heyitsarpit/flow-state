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
import * as Testing from "../../src/host/testing/index.ts";
import type { StoryRun } from "../../src/host/testing/index.ts";
import * as Root from "../../src/index.ts";
import { type Actor, definition, Flow } from "../../src/index.ts";
import * as ReactRoute from "../../src/react/index.ts";
import { queryOf } from "../../fixtures/session/mail-dom.ts";
import { connect, type Origin, type Surface } from "../../src/index.ts";
import { handle } from "../../src/react/index.ts";
import { definePresentation, observe, play } from "../../src/host/testing/index.ts";

// Presentation's public words, pinned two-sided on the routes (Presentation R1-R14; PT7).

declare const search: Actor<typeof MailSearch>;
declare const menu: Actor<typeof RowMenu>;
declare const surface: Surface;
declare const form: HTMLFormElement;
declare const input: HTMLInputElement;
declare const root: HTMLElement;
declare const run: StoryRun<"a">;

type Spread = ReactRoute.Spread;

describe("Presentation types", () => {
  it("Presentation R2: `.from` builds the event from the prop's own event, with no annotation", () => {
    expectTypeOf(
      handle(search, {
        onChange: MailSearch.E.QueryChanged.from((e) => ({ query: e.currentTarget.value })),
      }),
    ).toEqualTypeOf<Spread>();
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
    expectTypeOf(
      handle.useCallback(
        menu,
        (open: boolean, details: { readonly reason: string; readonly event: Event }) =>
          open
            ? RowMenu.E.Open({ itemId: "m-7" })
            : RowMenu.E.Close({ itemId: "m-7", reason: details.reason }),
        { sends: [RowMenu.E.Open, RowMenu.E.Close] },
      ),
    ).toEqualTypeOf<
      (open: boolean, details: { readonly reason: string; readonly event: Event }) => void
    >();
    // @ts-expect-error Presentation R3: useCallback refuses an event outside `sends`, as callback does
    handle.useCallback(menu, () => RowMenu.E.Archive(), { sends: [RowMenu.E.Close] });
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
    expectTypeOf(
      Root.handle(menu, { click: RowMenu.E.Archive() }),
    ).toEqualTypeOf<Root.Connectable>();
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
    expectTypeOf(ReactRoute.FlowProvider).toBeCallableWith({ surface, children: null });
    expectTypeOf(Testing.StoryPlayer({ run })).toEqualTypeOf<React.ReactNode>();
    // @ts-expect-error Testing O9: StoryPlayer takes no event callbacks
    void Testing.StoryPlayer({ run, onSend: () => undefined });
  });

  it("Presentation R2: an ending refuses a mapping that may return null; it takes one that may not", () => {
    definition({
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

    definition({
      id: "Types/Null",
      states: ["A"],
      events: {},
      internalEvents: { Done: { user: Schema.String }, Unsure: Flow.uncertain({}) },
      operations: ({ E }) => ({
        signIn: signIn.outcomes({
          /* oxlint-disable flow-state/paired-refusals -- the same ending's exact positive is Types/Ok's above */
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
    void definition({ id: "T/P", states: ["A"], events: { E: { p: P(S) } } });
  });

  it("Package O1: the routes export the words", () => {
    expectTypeOf(connect.all).toEqualTypeOf<
      (...disconnects: ReadonlyArray<() => void>) => () => void
    >();
    expectTypeOf(ReactRoute.handle.skip).toBeFunction();
    expectTypeOf(Root.handle.declare).toBeFunction();
    expectTypeOf(Root.surfaceOf).returns.toEqualTypeOf<Surface>();
    expectTypeOf(Testing.frameSurface).returns.toEqualTypeOf<Surface>();
    expectTypeOf(Testing.observe).returns.toEqualTypeOf<Testing.Observed>();
    expectTypeOf(Testing.StoryFrame).toBeFunction();
  });

  it("Presentation R7, R8: a frame Surface and StoryFrame take the frame alone; a frame is of one tab", () => {
    expectTypeOf(Testing.frameSurface).parameters.toEqualTypeOf<[frame: Testing.Frame]>();
    expectTypeOf<keyof Testing.StoryFrameProps>().toEqualTypeOf<"frame" | "children">();
  });
});
