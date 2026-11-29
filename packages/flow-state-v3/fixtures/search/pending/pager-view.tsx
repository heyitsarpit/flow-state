import { useActor, useOnEmit, useView } from "../../../src/react/index.ts";
import { Pager, PagerMachine, pagesOf } from "../machines/pager.ts";

/**
 * A results list's pager: how many results the read found and how many a page holds are props
 * from the list, and each page change is told back to the list, which reads from its offset.
 *
 * **When to use**
 *
 * Under a results list that owns its read, inside a FlowProvider whose app holds the pager.
 *
 * **Details**
 *
 * When the results shrink below the page shown, the pager moves to the last page and tells the
 * list, after the commit that shows the new total. "Read the page again" tells the list the page
 * it shows, moving nothing, as a screen reader asks.
 */
export function ResultsPager({
  total,
  size,
  onPage,
}: {
  readonly total: number;
  readonly size: number;
  readonly onPage: (page: number, offset: number) => void;
}) {
  const pager = useActor(PagerMachine, { props: { total, size } });

  useOnEmit(pager, { PageChanged: ({ page, offset }) => onPage(page, offset) });

  const page = useView(pager, (s) => s.memory.page);
  const pages = useView(pager, (s) => pagesOf(s.props));

  return (
    <nav data-page={page} data-pages={pages}>
      <button type="button" onClick={() => pager.send(Pager.E.Prev())}>
        Previous
      </button>
      <button type="button" onClick={() => pager.send(Pager.E.Next())}>
        Next
      </button>
      <button type="button" onClick={() => pager.send(Pager.E.Announce())}>
        Read the page again
      </button>
    </nav>
  );
}
