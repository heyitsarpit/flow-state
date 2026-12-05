"use client";

import { Children, type ReactNode, useState } from "react";

/**
 * The Fragments diagram: the Deposit as written, and the flat graph it compiles to, behind one
 * button.
 *
 * Use it with exactly two children: the written figure, then the compiled figure. Each is a
 * numbered textbook figure that carries its own caption. Both render on the server; the button
 * cross-fades between them in 200 ms. The one not shown is `inert`, so assistive technology and
 * the keyboard skip it. Gotchas: it throws on any other number of children.
 */
export function FragmentsToggle({ children }: { readonly children: ReactNode }) {
  const [compiled, setCompiled] = useState(false);
  const nodes = Children.toArray(children);

  if (nodes.length !== 2) {
    throw new Error(`FragmentsToggle takes two children, got ${nodes.length}`);
  }

  const panels = [
    { view: "written", inert: compiled, nodes: nodes.slice(0, 1) },
    { view: "compiled", inert: !compiled, nodes: nodes.slice(1) },
  ];

  return (
    <div className="fs-diagram-toggle">
      <button type="button" className="fs-btn" onClick={() => setCompiled((value) => !value)}>
        {compiled ? "Show as written" : "Show compiled"}
      </button>
      <div className="fs-diagram-toggle-stage">
        {panels.map((panel) => (
          <div key={panel.view} className="fs-diagram-toggle-panel" inert={panel.inert}>
            <div className="fs-diagram-toggle-body">{panel.nodes}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
