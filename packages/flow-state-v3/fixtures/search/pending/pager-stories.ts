import { Story } from "../../../src/host/testing/index.ts";
import { Pager, PagerMachine } from "./pager.ts";

/**
 * A pager over 95 results at 20 a page: five pages, on the first.
 */
export const pagerStory = (id: string) =>
  Story.machine(PagerMachine, { id, props: { total: 95, size: 20 } });

/**
 * The user pages to the last page and back one; past the end, a page that does not exist and the
 * page already shown are refused.
 */
export const pagerUsual = pagerStory("search/pager-usual")
  .send(Pager.E.Next())
  .send(Pager.E.Go({ page: 4 }))
  .checkpoint("last")
  .send(Pager.E.Next())
  .send(Pager.E.Go({ page: 5 }))
  .send(Pager.E.Go({ page: 4 }))
  .checkpoint("past the end")
  .send(Pager.E.Prev())
  .checkpoint("back one");

/**
 * On the last of five pages the results shrink to 41: three pages, so the pager moves to the
 * third and tells the view; the same total again is silent; the results grow, which moves
 * nothing; then they empty, and the pager moves to the one page left. Wrong ending: the pager
 * stays on page five of three and the view reads an empty page.
 */
export const pagerShrunk = pagerStory("search/pager-shrunk")
  .send(Pager.E.Go({ page: 4 }))
  .checkpoint("last")
  .props({ total: 41 })
  .checkpoint("shrunk")
  .props({ total: 41 })
  .checkpoint("same")
  .props({ total: 400 })
  .checkpoint("grown")
  .props({ total: 0 })
  .checkpoint("emptied");

/**
 * A pager made before the read lands has the defaults: no results, one page, and every move,
 * the one page included, is refused; once the read lands it pages.
 */
export const pagerDefaults = Story.machine(PagerMachine, { id: "search/pager-defaults" })
  .checkpoint("made")
  .send(Pager.E.Next())
  .send(Pager.E.Prev())
  .send(Pager.E.Go({ page: 0 }))
  .checkpoint("refused")
  .props({ total: 21 })
  .send(Pager.E.Next())
  .checkpoint("second page");

/**
 * Totals at the edges: exactly one page, 2^53 results, and a page size of one.
 */
export const pagerEdges = Story.machine(PagerMachine, {
  id: "search/pager-edges",
  props: { total: 20, size: 20 },
})
  .send(Pager.E.Next())
  .checkpoint("one page")
  .props({ total: 2 ** 53 })
  .send(Pager.E.Go({ page: Math.ceil(2 ** 53 / 20) - 1 }))
  .checkpoint("far")
  .props({ size: 1 })
  .send(Pager.E.Next())
  .checkpoint("size one");

/**
 * Every pager Story, by name.
 */
export const pagerStories = { pagerUsual, pagerShrunk, pagerDefaults, pagerEdges };
