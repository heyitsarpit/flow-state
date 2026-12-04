"use client";

import { Children, type ReactNode, useState } from "react";

const SHOW_COMPILED = "Show compiled";
const SHOW_AS_WRITTEN = "Show as written";

/**
 * The Fragments diagram: the Deposit as written, and the flat graph it compiles to, behind one
 * button.
 *
 * Use it with two children pairs, each a Mermaid figure followed by its legend line. Both
 * pairs render on the server; the button cross-fades between them in 200 ms and swaps the legend
 * with its figure. The inactive pair is hidden from assistive technology and the keyboard.
 */
export function FragmentsToggle({ children }: { readonly children: ReactNode }) {
  const [compiled, setCompiled] = useState(false);
  const nodes = Children.toArray(children);

  const panels = [
    { view: "written", shown: !compiled, nodes: nodes.slice(0, 2) },
    { view: "compiled", shown: compiled, nodes: nodes.slice(2, 4) },
  ] as const;

  return (
    <div className="fs-diagram-toggle">
      <button
        type="button"
        className="fs-btn"
        aria-pressed={compiled}
        onClick={() => setCompiled((value) => !value)}
      >
        {compiled ? SHOW_AS_WRITTEN : SHOW_COMPILED}
      </button>
      <div className="fs-diagram-toggle-stack" data-view={compiled ? "compiled" : "written"}>
        {panels.map((panel) => (
          <div
            key={panel.view}
            className="fs-diagram-toggle-panel"
            data-active={panel.shown}
            aria-hidden={!panel.shown}
            inert={!panel.shown}
          >
            {panel.nodes}
          </div>
        ))}
      </div>
    </div>
  );
}
