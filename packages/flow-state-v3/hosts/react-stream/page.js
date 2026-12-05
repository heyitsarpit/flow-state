// The streamed page: two segments that resolve out of order, each hydrating under its own
// boundary with the request's one payload (React 18 has no request cache, so a first load is one
// capture), and a later boundary whose payload the browser fetches after ready.
import { createElement as h, Suspense, useState } from "react";
import { Boundary, Providers } from "./shared/views.js";
import { REPORT } from "./shared/report.js";

// On the server, its children wait `ms` (one wait per request and segment); in the browser they
// render at once, so hydration finds what the server sent.
function Delay({ waits, name, ms, children }) {
  if (waits === undefined) return children;

  const known = waits.get(name) ?? { done: false, promise: undefined };

  if (known.promise === undefined) {
    known.promise = new Promise((resolve) => setTimeout(resolve, ms)).then(() => {
      known.done = true;
    });
    waits.set(name, known);
  }

  if (!known.done) throw known.promise;

  return children;
}

// A boundary mounted once the reader asks, over a payload the browser fetches then.
function More() {
  const [payload, setPayload] = useState(undefined);

  const fetchMore = () =>
    fetch("/more")
      .then((response) => response.json())
      .then(setPayload);

  return payload === undefined
    ? h("button", { type: "button", "data-more": "", onClick: fetchMore }, "more")
    : h(Boundary, { name: "more", payload });
}

export function Document({ payloadText, waits }) {
  const payload = JSON.parse(payloadText);

  return h(
    "html",
    { lang: "en" },
    h(
      "head",
      null,
      h("script", { dangerouslySetInnerHTML: { __html: REPORT } }),
      h("script", {
        id: "payload",
        type: "application/json",
        dangerouslySetInnerHTML: { __html: payloadText },
      }),
    ),
    h(
      "body",
      null,
      h(
        Providers,
        null,
        h(
          "main",
          null,
          h(
            Suspense,
            { fallback: h("p", null, "first loading") },
            h(Delay, { waits, name: "first", ms: 1000 }, h(Boundary, { name: "first", payload })),
          ),
          h(
            Suspense,
            { fallback: h("p", null, "second loading") },
            h(Delay, { waits, name: "second", ms: 400 }, h(Boundary, { name: "second", payload })),
          ),
          h(More),
        ),
      ),
    ),
  );
}
