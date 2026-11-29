import { useActor, useOnEmit, useView } from "../../../src/react/index.ts";
import type { Entries } from "../commands.ts";
import { highlightIn, Menu, MenuMachine } from "../machines/menu.ts";

/**
 * The command menu an editor opens beside itself: the editor's commands and whether the menu shows
 * are props, and the command chosen is told back to the editor, which runs it.
 *
 * **When to use**
 *
 * Inside a FlowProvider whose app holds the menu, once per editor.
 *
 * **Details**
 *
 * The first frame already highlights the first enabled command of the editor's list. A new list
 * from the editor drops a highlight it no longer shows.
 */
export function CommandMenu({
  commands,
  open,
  onRun,
}: {
  readonly commands: typeof Entries.Type;
  readonly open: boolean;
  readonly onRun: (command: string, label: string) => void;
}) {
  const menu = useActor(MenuMachine, { props: { commands, open } });

  useOnEmit(menu, { Chose: ({ command, label }) => onRun(command, label) });

  const highlighted = useView(menu, (s) => highlightIn(s.props, s.memory));
  const query = useView(menu, (s) => s.memory.query);

  return (
    <div role="listbox" data-highlighted={highlighted ?? ""} data-open={String(open)}>
      <input
        aria-label="command"
        value={query}
        onChange={(event) => menu.send(Menu.E.Typed({ text: event.currentTarget.value }))}
        onKeyDown={(event) => {
          if (event.key === "Enter") menu.send(Menu.E.Enter());

          if (event.key === "ArrowDown") menu.send(Menu.E.Move({ by: 1 }));

          if (event.key === "ArrowUp") menu.send(Menu.E.Move({ by: -1 }));
        }}
      />
    </div>
  );
}
