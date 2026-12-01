import { StrictMode } from "react";
import { CommandMenu } from "../menu-view.tsx";
import type { Menu } from "../machines/menu.ts";

/**
 * Mounts {@link CommandMenu} inside React `StrictMode` so Story renders prove the first frame
 * already highlights the first enabled command and attaches one menu (`React O2`).
 *
 * **When to use**
 *
 * In Story `render` steps checking `StrictMode` initial attach and pre-attach props.
 */
export function StrictCommandMenu({
  commands,
  open,
  onRun,
}: {
  readonly commands: (typeof Menu.Props.Type)["commands"];
  readonly open: boolean;
  readonly onRun: (command: string, label: string) => void;
}) {
  return (
    <StrictMode>
      <CommandMenu commands={commands} open={open} onRun={onRun} />
    </StrictMode>
  );
}
