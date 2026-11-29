import { useActorByRef, useOnEmit, useView } from "../../../src/react/index.ts";
import { Board } from "../machines/board.ts";
import { roadmap } from "../told-app.ts";

/**
 * The roadmap board's checklist bar: "check all" for each card the page lists, and a line for each
 * item a check ticked, told by the item itself with the column, card and item keys along its
 * address.
 *
 * **When to use**
 *
 * Inside a FlowProvider whose app holds the workspace and the boards.
 */
export function ChecklistBar({
  cards,
  onChecked,
}: {
  readonly cards: ReadonlyArray<string>;
  readonly onChecked: (text: string, keys: ReadonlyArray<string>) => void;
}) {
  const board = useActorByRef(roadmap, {});

  useOnEmit(board, {
    lanes: { stack: { checklist: { Checked: ({ text }, { keys }) => onChecked(text, keys) } } },
  });

  const columns = useView(board, (s) => s.memory.columns.map((c) => c.id));

  return (
    <ul data-columns={columns.join(",")}>
      {cards.map((card) => (
        <li key={card}>
          <button type="button" onClick={() => board.send(Board.E.CheckAll({ card }))}>
            Check all on {card}
          </button>
        </li>
      ))}
    </ul>
  );
}
