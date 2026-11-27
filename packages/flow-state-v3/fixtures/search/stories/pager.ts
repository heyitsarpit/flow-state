import { samplesOf, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { Pager, PagerMachine } from "../machines/pager.ts";

/**
 * A pager over 95 results at 20 a page: five pages, on the first.
 */
export const pagerStory = (id: string) =>
  Story.machine(PagerMachine, { id, props: { total: 95, size: 20 }, runRules });

const changed = (page: number, offset: number) =>
  ({
    name: "PageChanged",
    payload: { page, offset },
  }) as const;

/**
 * The user pages to the last page and back one; past the end, a page that does not exist and the
 * page already shown are refused.
 */
export const pagerUsual = pagerStory("search/pager-usual")
  .send(Pager.E.Next())
  .send(Pager.E.Go({ page: 4 }))
  .emits([changed(1, 20), changed(4, 80)])
  .checkpoint("last")
  .send(Pager.E.Next())
  .send(Pager.E.Go({ page: 5 }))
  .send(Pager.E.Go({ page: 4 }))
  .emits([])
  .checkpoint("past the end")
  .send(Pager.E.Prev())
  .emits([changed(3, 60)])
  .checkpoint("back one");

/**
 * On the last of five pages the results shrink to 41: three pages, so the pager moves to the
 * third and tells the view; the same total again is silent; the results grow, which moves
 * nothing; then they empty, and the pager moves to the one page left. Wrong ending: the pager
 * stays on page five of three and the view reads an empty page.
 */
export const pagerShrunk = pagerStory("search/pager-shrunk")
  .send(Pager.E.Go({ page: 4 }))
  .emits([changed(4, 80)])
  .checkpoint("last")
  .props({ total: 41 })
  .emits([changed(2, 40)])
  .checkpoint("shrunk")
  .props({ total: 41 })
  .checkpoint("same")
  .props({ total: 400 })
  .emits([])
  .checkpoint("grown")
  .props({ total: 0 })
  .emits([changed(0, 0)])
  .checkpoint("emptied");

/**
 * A pager made before the read lands has the defaults: no results, one page, and every move,
 * the one page included, is refused; once the read lands it pages.
 */
export const pagerDefaults = Story.machine(PagerMachine, { id: "search/pager-defaults", runRules })
  .checkpoint("made")
  .send(Pager.E.Next())
  .send(Pager.E.Prev())
  .send(Pager.E.Go({ page: 0 }))
  .emits([])
  .checkpoint("refused")
  .props({ total: 21 })
  .send(Pager.E.Next())
  .emits([changed(1, 20)])
  .checkpoint("second page");

const LAST = Math.ceil(2 ** 53 / 20) - 1;

/**
 * Totals at the edges: exactly one page, 2^53 results, and a page size of one.
 */
export const pagerEdges = Story.machine(PagerMachine, {
  id: "search/pager-edges",
  props: { total: 20, size: 20 },
  runRules,
})
  .send(Pager.E.Next())
  .emits([])
  .checkpoint("one page")
  .props({ total: 2 ** 53 })
  .send(Pager.E.Go({ page: LAST }))
  .emits([changed(LAST, LAST * 20)])
  .checkpoint("far")
  .props({ size: 1 })
  .send(Pager.E.Next())
  .emits([changed(LAST + 1, LAST + 1)])
  .checkpoint("size one");

/**
 * Results that change faster than the user pages: on the last of five pages, the view sends the
 * totals from 95 down to 0, one result fewer each time. Only the totals that drop the shown page
 * move it, each by one reaction that tells the view once, in order.
 */
export const pagerBurst = Array.from({ length: 96 }, (_, n) => 95 - n)
  .reduce(
    (story, total) => story.props({ total }),
    pagerStory("search/pager-burst")
      .send(Pager.E.Go({ page: 4 }))
      .emits([changed(4, 80)]),
  )
  .emits([changed(3, 60), changed(2, 40), changed(1, 20), changed(0, 0)])
  .checkpoint("emptied");

/**
 * Every pager Story, by name.
 */
export const pagerStories = { pagerUsual, pagerShrunk, pagerDefaults, pagerEdges, pagerBurst };

/**
 * What a results list's view does with its pager, for generated runs: every move, and the props
 * at their edges (no results, 2^53 of them, a total the Schema refuses, and each prop back to its
 * default).
 */
export const pagerSamples = samplesOf({
  id: "search-pager",
  story: pagerStory("search-pager/samples"),
  names: { setup: "PagerMachine", fixtures: [] },
  actors: {},
  servers: {},
  failures: [],
  landedFailures: [],
  controls: [],
  values: {},
  steps: (story) =>
    story
      .send(Pager.E.Next())
      .send(Pager.E.Prev())
      .send(Pager.E.Go({ page: 2 }))
      .send(Pager.E.Announce())
      .props({ total: 41 })
      .props({ total: 0 })
      .props({ total: 2 ** 53 })
      .props({ size: 2 ** 53 })
      .props({ total: -1 })
      .props({ total: undefined })
      .props({ size: undefined }),
});
