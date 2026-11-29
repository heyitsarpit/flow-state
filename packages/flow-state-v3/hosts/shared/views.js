"use client";

// The views every host renders, written with createElement so plain Node, Next and Vite read them
// alike: a boundary per payload, its note shown at once and its badge only once asked for, and the
// draft a reader types.
import { createElement as h, useEffect, useState } from "react";
import { FlowProvider, Hydrate, useActorByRef, useView } from "flow-state-v3/react";
import { badgeOf, clientSetup, Note, noteOf } from "./app.js";

export function Providers({ children }) {
  return h(FlowProvider, { setup: clientSetup }, children);
}

// The note of `name`, held while mounted; it tells the page once it has committed.
function NoteText({ name }) {
  const note = useActorByRef(noteOf(name), {});
  const text = useView(note, (s) => s.memory.text);

  useEffect(() => {
    window.__flowReady.push(name);
  }, [name]);

  return h("p", { "data-note": name }, text);
}

function BadgeText({ name }) {
  const badge = useActorByRef(badgeOf(name), {});
  const text = useView(badge, (s) => s.memory.text);

  return h("p", { "data-badge": name }, text);
}

// The badge of `name`, shown only once the reader asks: the boundary's hold keeps it till then.
function LaterBadge({ name }) {
  const [shown, setShown] = useState(false);

  return shown
    ? h(BadgeText, { name })
    : h("button", { type: "button", "data-show": name, onClick: () => setShown(true) }, "show");
}

export function Boundary({ name, payload, children }) {
  return h(
    Hydrate,
    { payload },
    h(
      "section",
      { "data-boundary": name },
      h(NoteText, { name }),
      h(LaterBadge, { name }),
      children,
    ),
  );
}

// The draft a reader types, saved at once.
export function DraftBox() {
  const draft = useActorByRef(noteOf("draft"), {});
  const text = useView(draft, (s) => s.memory.text);

  return h(
    "div",
    null,
    h("p", { "data-draft": "" }, text),
    h(
      "button",
      {
        type: "button",
        "data-type-draft": "",
        onClick: () => draft.send(Note.E.Write({ text: "typed" })),
      },
      "type",
    ),
  );
}
