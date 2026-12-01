"use client";

import { useState } from "react";

export function PersistenceTabsDemo() {
  const [storedCart, setStoredCart] = useState<ReadonlyArray<string>>(["tea"]);
  const [tab1Cart, setTab1Cart] = useState<ReadonlyArray<string>>(["tea"]);
  const [tab1Search, setTab1Search] = useState("matcha");
  const [tab2Open, setTab2Open] = useState(false);
  const [tab2Cart, setTab2Cart] = useState<ReadonlyArray<string>>([]);

  const [note, setNote] = useState(
    "Cart has persist: true (saved to IndexedDB). Search is ephemeral.",
  );

  const addItem = (sku: string) => {
    const next = [...tab1Cart, sku];
    setTab1Cart(next);
    setStoredCart(next);
    setNote(`Added "${sku}" → flushed to IndexedDB scope "shop".`);
  };

  const reloadTab1 = () => {
    setTab1Cart([...storedCart]);
    setTab1Search("");
    setNote('Reloaded Tab 1: Cart restored from IndexedDB, Search reset to "".');
  };

  const forgetLogout = () => {
    setStoredCart([]);
    setTab1Cart([]);
    setTab1Search("");
    setNote('dispose({ forget: true }) wiped IndexedDB scope "shop".');
  };

  return (
    <figure className="fs-figure">
      <div className="fs-demo-head">
        <span className="fs-demo-title">Persistence, Reload & Second-Tab Isolation</span>
        <div className="fs-demo-row">
          <button
            type="button"
            className="fs-btn"
            data-active={tab2Open}
            onClick={() => {
              setTab2Open((open) => !open);
              setTab2Cart([]);
              setNote("Opened Tab 2 via .openTab(): isolated so it cannot corrupt Tab 1's store.");
            }}
          >
            {tab2Open ? "Close Tab 2" : "+ Open Tab 2"}
          </button>
        </div>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          gap: "0.85rem",
        }}
      >
        <div
          style={{
            border: "1px solid var(--fs-mark)",
            background: "var(--fs-paper)",
            padding: "0.75rem",
          }}
        >
          <div
            className="fs-demo-title"
            style={{ marginBottom: "0.45rem", color: "var(--fs-mark)" }}
          >
            Tab 1 (Primary Owner)
          </div>
          <div
            style={{
              fontFamily: "var(--fs-mono)",
              fontSize: "0.75rem",
              display: "grid",
              gap: "0.35rem",
            }}
          >
            <div>
              Cart{" "}
              <span className="fs-badge" data-tone="ok">
                persist: true
              </span>
              : <strong>[{tab1Cart.join(", ")}]</strong>
            </div>
            <div>
              Search <span className="fs-badge">ephemeral</span>:{" "}
              <strong>&quot;{tab1Search}&quot;</strong>
            </div>
          </div>
        </div>

        {tab2Open && (
          <div
            style={{
              border: "1px dashed var(--fs-rule-strong)",
              background: "var(--fs-paper)",
              padding: "0.75rem",
            }}
          >
            <div className="fs-demo-title" style={{ marginBottom: "0.45rem" }}>
              Tab 2 (Isolated Secondary)
            </div>
            <div
              style={{
                fontFamily: "var(--fs-mono)",
                fontSize: "0.75rem",
                display: "grid",
                gap: "0.35rem",
              }}
            >
              <div>
                Cart{" "}
                <span className="fs-badge" data-tone="warn">
                  isolated
                </span>
                : <strong>[{tab2Cart.join(", ")}]</strong>
              </div>
              <div style={{ color: "var(--fs-ink-muted)" }}>
                Cannot overwrite Tab 1&apos;s IndexedDB claim.
              </div>
            </div>
          </div>
        )}
      </div>

      <div
        style={{
          marginTop: "0.75rem",
          padding: "0.6rem 0.85rem",
          border: "1px solid var(--fs-ok)",
          background: "var(--fs-ok-wash)",
          fontFamily: "var(--fs-mono)",
          fontSize: "0.76rem",
          color: "var(--fs-ok)",
        }}
      >
        IndexedDB (scope: &quot;shop&quot;) → cart.skus = [{storedCart.join(", ")}]
      </div>

      <div className="fs-machine-events">
        <span className="fs-control-label">Send event:</span>
        <button
          type="button"
          className="fs-btn"
          data-variant="event"
          onClick={() => addItem("jam")}
        >
          ⚡ Cart.E.Add(&quot;jam&quot;)
        </button>
        <button type="button" className="fs-btn" onClick={reloadTab1}>
          Reload Tab 1
        </button>
        <button type="button" className="fs-btn" onClick={forgetLogout}>
          dispose(&#123; forget: true &#125;)
        </button>
      </div>

      <div className="fs-machine-log">{note}</div>

      <figcaption>
        <b>Try it:</b> add <code>&quot;jam&quot;</code>, then click <code>Reload Tab 1</code> to see{" "}
        <code>Cart</code> restore from IndexedDB while <code>Search</code> resets cleanly. Click{" "}
        <code>dispose(&#123; forget: true &#125;)</code> to wipe storage on logout.
      </figcaption>
    </figure>
  );
}
