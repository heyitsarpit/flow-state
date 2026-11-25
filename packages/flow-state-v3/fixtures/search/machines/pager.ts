import { Effect, Schema } from "effect";
import { definition, deny, Flow, machine } from "../../../src/index.ts";

/**
 * A results list's pager, which the list's view makes for itself: how many results there are and
 * how many a page holds are the view's, from the read it shows; the page the user is on is the
 * pager's own.
 */
export const Pager = definition({
  id: "Search/Pager",
  states: ["READY"],
  events: { Next: {}, Prev: {}, Go: { page: Schema.Number }, Announce: {} },
  internalEvents: { Shrunk: {} },
  memory: { page: Flow.initial(Schema.Number, 0) },
  props: {
    total: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0)).pipe(
      Schema.withDecodingDefaultKey(Effect.succeed(0)),
    ),
    size: Schema.Number.check(Schema.isGreaterThan(0)).pipe(
      Schema.withDecodingDefaultKey(Effect.succeed(20)),
    ),
  },
  emits: { PageChanged: { page: Schema.Number, offset: Schema.Number } },
});

type PagerProps = typeof Pager.Props.Type;

/**
 * How many pages the view's results fill: one at least, so an empty list still has a page.
 */
export const pagesOf = (props: PagerProps) => Math.max(1, Math.ceil(props.total / props.size));

const moved = (props: PagerProps, page: number) => ({ page, offset: page * props.size });

/**
 * The pager: Next, Prev and Go move within the pages the results fill and tell the view once
 * which page to read, with its first result's offset; a move off either end, or to the page
 * already shown, is refused. When the
 * results shrink below the page the user is on, the pager moves to the last page and tells the
 * view; results that grow, or shrink above that page, move nothing. Announce tells the view the
 * page it shows again, moving nothing, as a list that re-mounted or a screen reader asks.
 */
export const PagerMachine = machine(Pager, ({ S, E, P, emits }) => ({
  default: S.READY,
  onProps: [P.total.change({ when: (now, before) => now < before, event: E.Shrunk })],
  on: {
    Next: {
      guard: [({ memory, props }) => memory.page < pagesOf(props) - 1 || deny("LastPage")],
      updateMemory: ({ memory }) => ({ page: memory.page + 1 }),
      emit: [emits.PageChanged.from(({ memory, props }) => moved(props, memory.page + 1))],
    },
    Prev: {
      guard: [({ memory }) => memory.page > 0 || deny("FirstPage")],
      updateMemory: ({ memory }) => ({ page: memory.page - 1 }),
      emit: [emits.PageChanged.from(({ memory, props }) => moved(props, memory.page - 1))],
    },
    Go: {
      guard: [
        ({ event, props }) =>
          (Number.isInteger(event.page) && event.page >= 0 && event.page < pagesOf(props)) ||
          deny("NoSuchPage"),
        ({ event, memory }) => event.page !== memory.page || deny("SamePage"),
      ],
      updateMemory: ({ event }) => ({ page: event.page }),
      emit: [emits.PageChanged.from(({ event, props }) => moved(props, event.page))],
    },
    Announce: {
      emit: [emits.PageChanged.from(({ memory, props }) => moved(props, memory.page))],
    },
    Shrunk: [
      {
        guard: [({ memory, props }) => memory.page >= pagesOf(props) || deny("StillShown")],
        updateMemory: ({ props }) => ({ page: pagesOf(props) - 1 }),
        emit: [emits.PageChanged.from(({ props }) => moved(props, pagesOf(props) - 1))],
      },
      {},
    ],
  },
}));
