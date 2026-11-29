import { useRef } from "react";
import { useActor, useOnEmit, useView } from "../../../src/react/index.ts";
import { CardMenu, CardMenuMachine } from "../machines/card-menu.ts";

/**
 * One card's "⋯" button and its menu: the card's priority and whether the board is read-only are
 * the view's props; the menu tells the view the item chosen and the priority asked for, and when
 * Escape or a choice closes it, focus goes back to the button.
 *
 * **When to use**
 *
 * Once per card a board view shows, inside a FlowProvider whose app holds the card menu.
 *
 * **Details**
 *
 * Focus arrives after the commit of the render that shows the menu closed, so the button it
 * focuses is the one on screen and the menu's items are gone.
 */
export function CardMenuButton({
  card,
  board,
  workspace,
  priority,
  readOnly,
  onChose,
  onPriority,
  onFocus,
}: {
  readonly card: string;
  readonly board: string;
  readonly workspace: string;
  readonly priority: typeof CardMenu.Props.Type.priority;
  readonly readOnly: boolean;
  readonly onChose: (item: string) => void;
  readonly onPriority: (level: typeof CardMenu.Props.Type.priority) => void;
  readonly onFocus: (menuShown: boolean) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const items = useRef<HTMLUListElement>(null);
  const triggerId = `menu-${card}`;

  const menu = useActor(CardMenuMachine, {
    input: { card, board, workspace },
    props: { triggers: [triggerId], readOnly, priority },
  });

  useOnEmit(menu, {
    Chose: ({ item }) => onChose(item),
    Prioritized: ({ level }) => onPriority(level),
    Focus: () => {
      onFocus(items.current !== null);
      trigger.current?.focus();
    },
  });

  const open = useView(menu, (s) => s.state.startsWith("OPEN"));
  const shownPriority = useView(menu, (s) => s.props.priority);

  return (
    <div data-card={card} data-priority={shownPriority}>
      <button
        ref={trigger}
        id={triggerId}
        type="button"
        onClick={() => menu.send(CardMenu.E.Open({ trigger: triggerId }))}
        onKeyDown={(event) => {
          if (event.key === "Escape") menu.send(CardMenu.E.Close({ reason: "escape" }));
        }}
      >
        ⋯
      </button>
      {open ? (
        <ul ref={items} role="menu">
          <li>
            <button type="button" onClick={() => menu.send(CardMenu.E.Choose({ item: "rename" }))}>
              Rename
            </button>
          </li>
          <li>
            <button type="button" onClick={() => menu.send(CardMenu.E.Priority({ level: "high" }))}>
              High priority
            </button>
          </li>
        </ul>
      ) : null}
    </div>
  );
}
