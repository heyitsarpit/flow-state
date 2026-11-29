import { useActorByRef, useView } from "../../src/react/index.ts";
import { page } from "./results-app.ts";

/**
 * The results page as the server renders it and the browser hydrates it: the query, the rows
 * shown and their total. It holds the page while mounted.
 *
 * **When to use**
 *
 * As the search route, inside the search app's FlowProvider, beneath the `Hydrate` of the payload
 * the server captured for the query in the URL.
 */
export function SearchPageView() {
  const results = useActorByRef(page, {});
  const q = useView(results, (s) => s.memory.q);
  const rows = useView(results, (s) => s.memory.rows);

  return (
    <section data-q={q} data-rows={rows.length}>
      <ol>
        {rows.map((row) => (
          <li key={row}>{row}</li>
        ))}
      </ol>
    </section>
  );
}
