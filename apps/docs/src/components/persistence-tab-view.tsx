"use client";

import { useActorByRef, useView } from "flow-state/react";
import { StateTile } from "./diagram-kit";
import { Cart, cartRef, Search, searchRef } from "./persistence-shop";

export function TabActorView({
  label,
  tone,
  note,
  interactive,
  onAfterAdd,
}: {
  readonly label: string;
  readonly tone: "mark" | "warn";
  readonly note: string;
  readonly interactive?: boolean | undefined;
  readonly onAfterAdd?: ((sku: string) => void) | undefined;
}) {
  const cart = useActorByRef(cartRef, {});
  const search = useActorByRef(searchRef, {});
  const skus = useView(cart, (s) => s.memory.skus);
  const text = useView(search, (s) => s.memory.text);

  return (
    <div
      style={{
        minWidth: 0,
        border: tone === "mark" ? "1px solid var(--fs-mark)" : "1px dashed var(--fs-warn)",
        background: "var(--fs-paper)",
        padding: "0.8rem",
      }}
    >
      <div
        className="fs-demo-title"
        style={{
          marginBottom: "0.5rem",
          color: tone === "mark" ? "var(--fs-mark)" : "var(--fs-warn)",
        }}
      >
        {label}
      </div>
      <div className="fs-tile-grid">
        <StateTile
          kicker="Cart (persist: true)"
          value={`[${skus.join(", ")}]`}
          tone={skus.length > 0 ? "ok" : "neutral"}
          sub={note}
        />
        <StateTile
          kicker="Search (ephemeral)"
          value={text === "" ? '""' : `"${text}"`}
          tone={text !== "" ? "mark" : "neutral"}
          sub="never persisted"
        />
      </div>
      {interactive === true && (
        <div className="fs-kcard-row" style={{ marginTop: "0.65rem" }}>
          <button
            type="button"
            className="fs-btn"
            onClick={() => {
              cart.send(Cart.E.Add({ sku: "jam" }));
              onAfterAdd?.("jam");
            }}
          >
            Tab 2: Add(&quot;jam&quot;)
          </button>
          <button
            type="button"
            className="fs-btn"
            onClick={() => search.send(Search.E.Type({ text: "matcha" }))}
          >
            Tab 2: Type(&quot;matcha&quot;)
          </button>
        </div>
      )}
    </div>
  );
}
