"use client";

import { Exit, Option } from "effect";
import { useEffect, useMemo, useRef, useState } from "react";
import { type Runtime, runtimeSetup } from "flow-state";
import { FlowProvider } from "flow-state/react";
import { CodeStrip, DiagramCard, EventButton, StateTile, useHydrated } from "./diagram-kit";
import { TabActorView } from "./persistence-tab-view";
import {
  Cart,
  cartRef,
  createObservableStoreLayer,
  hasNavigatorLocks,
  PERSISTENCE_CODE,
  runBoundaryExit,
  Search,
  searchRef,
  shopApp,
  type StoreSnapshot,
} from "./persistence-shop";

type LastAction = "boot" | "add" | "reload" | "forget" | "tab2";

const statusOfAction = (lastAction: LastAction, booted: boolean) => {
  if (lastAction === "forget") return "warn" as const;

  if (lastAction === "reload") return "done" as const;

  return booted ? ("running" as const) : ("idle" as const);
};

const activeCodeOfAction = (lastAction: LastAction) => {
  if (lastAction === "forget") return ["forget"];

  if (lastAction === "reload") return ["persist", "ephemeral"];

  if (lastAction === "tab2") return ["setup"];

  return ["persist"];
};

type ShopRuntime = Runtime<never, typeof shopApp>;

function LivePersistenceTabsDemo() {
  const [storeSnap, setStoreSnap] = useState<StoreSnapshot>({ keys: [], rawPreview: "[]" });

  const [statusNote, setStatusNote] = useState(
    'Tab 1 booted with persist: true on Cart. Try adding "jam" and typing in Search, then Reload.',
  );

  const [lastAction, setLastAction] = useState<LastAction>("boot");
  const [busy, setBusy] = useState(false);

  const storeLayer = useMemo(() => createObservableStoreLayer(setStoreSnap), []);

  const persistedSetup = useMemo(
    () =>
      runtimeSetup({
        app: shopApp,
        scope: "shop",
        persistence: { captureMs: 0 },
        services: storeLayer,
      }),
    [storeLayer],
  );

  const isolatedFallbackSetup = useMemo(
    () =>
      runtimeSetup({
        app: shopApp,
      }),
    [],
  );

  const [tab1Runtime, setTab1Runtime] = useState<ShopRuntime | undefined>(undefined);
  const [tab2Runtime, setTab2Runtime] = useState<ShopRuntime | undefined>(undefined);

  const mountedRef = useRef(true);
  const tab1Ref = useRef<ShopRuntime | undefined>(undefined);
  const tab2Ref = useRef<ShopRuntime | undefined>(undefined);

  useEffect(() => {
    mountedRef.current = true;
    let active = true;

    const bootInitial = async () => {
      const rt = persistedSetup.construct();
      tab1Ref.current = rt;

      await runBoundaryExit(rt.ready());

      if (!active || !mountedRef.current) {
        if (tab1Ref.current === rt) tab1Ref.current = undefined;

        await runBoundaryExit(rt.dispose());

        return;
      }

      const cart = rt.ensureActor(cartRef);
      const search = rt.ensureActor(searchRef);
      const cartSnap = cart.getSnapshot();

      if (Option.isNone(cartSnap) || cartSnap.value.memory.skus.length === 0) {
        cart.send(Cart.E.Add({ sku: "tea" }));
      }

      search.send(Search.E.Type({ text: "matcha" }));
      setTab1Runtime(rt);
    };

    void bootInitial();

    return () => {
      active = false;
      mountedRef.current = false;

      if (tab2Ref.current !== undefined) {
        void runBoundaryExit(tab2Ref.current.dispose());
        tab2Ref.current = undefined;
      }

      if (tab1Ref.current !== undefined) {
        void runBoundaryExit(tab1Ref.current.dispose());
        tab1Ref.current = undefined;
      }
    };
  }, [persistedSetup]);

  const isUnmounted = () => !mountedRef.current;

  const rebootTab1 = async (forget: boolean) => {
    if (busy || tab1Ref.current === undefined) return;

    setBusy(true);

    try {
      await runBoundaryExit(tab1Ref.current.dispose(forget ? { forget: true } : undefined));

      if (isUnmounted()) {
        tab1Ref.current = undefined;

        return;
      }

      const nextRt = persistedSetup.construct();
      tab1Ref.current = nextRt;
      const exit = await runBoundaryExit(nextRt.ready());

      if (isUnmounted()) {
        tab1Ref.current = undefined;
        await runBoundaryExit(nextRt.dispose());

        return;
      }

      if (Exit.isSuccess(exit)) {
        setTab1Runtime(nextRt);
        setLastAction(forget ? "forget" : "reload");
        setStatusNote(
          forget
            ? 'dispose({ forget: true }) cleared Store scope "shop" and rebooted Cart to [].'
            : 'Reloaded Tab 1: Cart restored its saved skus from Store; ephemeral Search reset to "".',
        );
      } else {
        tab1Ref.current = undefined;
        await runBoundaryExit(nextRt.dispose());
        setTab1Runtime(undefined);
        setStatusNote(
          forget
            ? "Forget reboot aborted before Tab 1 reached ready()."
            : "Reload aborted before Tab 1 reached ready().",
        );
      }
    } finally {
      if (!isUnmounted()) setBusy(false);
    }
  };

  const toggleTab2 = async () => {
    if (busy) return;

    setBusy(true);

    try {
      if (tab2Ref.current !== undefined) {
        const closing = tab2Ref.current;
        tab2Ref.current = undefined;
        await runBoundaryExit(closing.dispose());

        if (isUnmounted()) return;

        setTab2Runtime(undefined);
        setLastAction("boot");
        setStatusNote("Closed Tab 2.");

        return;
      }

      const rt2 = hasNavigatorLocks()
        ? persistedSetup.construct()
        : isolatedFallbackSetup.construct();

      tab2Ref.current = rt2;
      const exit = await runBoundaryExit(rt2.ready());

      if (isUnmounted()) {
        tab2Ref.current = undefined;
        await runBoundaryExit(rt2.dispose());

        return;
      }

      if (Exit.isSuccess(exit)) {
        setTab2Runtime(rt2);
        setLastAction("tab2");
        setStatusNote(
          "Opened Tab 2 while Tab 1 holds the ScopeLock — Tab 2 runs isolated without overwriting Tab 1's Store.",
        );
      } else {
        tab2Ref.current = undefined;
        await runBoundaryExit(rt2.dispose());
        setTab2Runtime(undefined);
      }
    } finally {
      if (!isUnmounted()) setBusy(false);
    }
  };

  const sendTab1AddJam = () => {
    const rt = tab1Ref.current;

    if (rt === undefined) return;

    rt.ensureActor(cartRef).send(Cart.E.Add({ sku: "jam" }));
    setLastAction("add");
    setStatusNote('Added "jam" → persisted to Store scope "shop".');
  };

  const sendTab1SearchMatcha = () => {
    const rt = tab1Ref.current;

    if (rt === undefined) return;

    rt.ensureActor(searchRef).send(Search.E.Type({ text: "matcha" }));
  };

  const cardStatus = statusOfAction(lastAction, tab1Runtime !== undefined);
  const activeCode = activeCodeOfAction(lastAction);
  const hasTab1 = tab1Runtime !== undefined;
  const hasTab2 = tab2Runtime !== undefined;

  return (
    <DiagramCard
      status={cardStatus}
      title="Persistence, Reload & Second-Tab Isolation"
      summary={statusNote}
      headerRight={
        <>
          <button
            type="button"
            className="fs-btn"
            data-active={hasTab2 ? "true" : undefined}
            disabled={busy || !hasTab1}
            onClick={() => void toggleTab2()}
          >
            {hasTab2 ? "Close Tab 2" : "+ Open Tab 2"}
          </button>
          <button
            type="button"
            className="fs-btn"
            disabled={busy || !hasTab1}
            onClick={() => void rebootTab1(false)}
          >
            Reload Tab 1
          </button>
          <button
            type="button"
            className="fs-btn"
            disabled={busy || !hasTab1}
            onClick={() => void rebootTab1(true)}
          >
            dispose(&#123; forget: true &#125;)
          </button>
        </>
      }
      controls={
        <div className="fs-kcard-row">
          <span className="fs-control-label">Send to Tab 1:</span>
          <EventButton
            label='Cart.E.Add("jam")'
            disabled={busy || !hasTab1}
            onClick={sendTab1AddJam}
          />
          <EventButton
            label='Search.E.Type("matcha")'
            disabled={busy || !hasTab1}
            onClick={sendTab1SearchMatcha}
          />
        </div>
      }
      code={
        <CodeStrip
          title="Cart (persisted) + Search (ephemeral)"
          lines={PERSISTENCE_CODE}
          activeIds={activeCode}
        />
      }
      caption={
        <>
          <b>Try it:</b> add <code>&quot;jam&quot;</code>, click <code>Reload Tab 1</code> to see
          real <code>CartMachine</code> restore from <code>Store</code> while{" "}
          <code>SearchMachine</code> resets, or open <code>Tab 2</code> to test second-tab
          isolation.
        </>
      }
    >
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
          gap: "0.85rem",
        }}
      >
        {tab1Runtime !== undefined ? (
          <FlowProvider runtime={tab1Runtime}>
            <TabActorView label="Tab 1 (Primary Scope Owner)" tone="mark" note="saved via Store" />
          </FlowProvider>
        ) : (
          <div style={{ padding: "0.8rem", border: "1px solid var(--fs-rule)" }}>
            Booting Tab 1 Runtime...
          </div>
        )}

        {tab2Runtime !== undefined && (
          <FlowProvider runtime={tab2Runtime}>
            <TabActorView
              label="Tab 2 (Isolated Second Tab)"
              tone="warn"
              note="SecondTabNoPersistence"
              interactive
            />
          </FlowProvider>
        )}
      </div>

      <div className="fs-tile-grid" style={{ marginTop: "0.85rem" }}>
        <StateTile
          kicker='Store (scope: "shop")'
          value={`cart.skus = ${storeSnap.rawPreview}`}
          tone={storeSnap.keys.length > 0 ? "ok" : "warn"}
          sub={
            storeSnap.keys.length > 0
              ? `${storeSnap.keys.length} persisted key(s) stored`
              : "store empty (cleared or fresh)"
          }
        />
      </div>
    </DiagramCard>
  );
}

export function PersistenceTabsDemo() {
  const hydrated = useHydrated();

  if (!hydrated) {
    return (
      <DiagramCard
        status="idle"
        title="Persistence, Reload & Second-Tab Isolation"
        summary="Cart has persist: true (saved to Store). Search is ephemeral."
        headerRight={
          <>
            <button type="button" className="fs-btn" disabled>
              + Open Tab 2
            </button>
            <button type="button" className="fs-btn" disabled>
              Reload Tab 1
            </button>
            <button type="button" className="fs-btn" disabled>
              dispose(&#123; forget: true &#125;)
            </button>
          </>
        }
        controls={
          <div className="fs-kcard-row">
            <span className="fs-control-label">Send to Tab 1:</span>
            <EventButton label='Cart.E.Add("jam")' disabled onClick={() => {}} />
            <EventButton label='Search.E.Type("matcha")' disabled onClick={() => {}} />
          </div>
        }
        code={
          <CodeStrip
            title="Cart (persisted) + Search (ephemeral)"
            lines={PERSISTENCE_CODE}
            activeIds={["persist"]}
          />
        }
        caption={
          <>
            <b>Try it:</b> add <code>&quot;jam&quot;</code>, click <code>Reload Tab 1</code> to see
            real <code>CartMachine</code> restore from <code>Store</code> while{" "}
            <code>SearchMachine</code> resets, or open <code>Tab 2</code> to test second-tab
            isolation.
          </>
        }
      >
        <div className="fs-tile-grid">
          <StateTile kicker="Cart (persist: true)" value="[tea]" tone="ok" sub="saved via Store" />
          <StateTile
            kicker="Search (ephemeral)"
            value='"matcha"'
            tone="mark"
            sub="never persisted"
          />
          <StateTile kicker='Store (scope: "shop")' value="cart.skus = [tea]" tone="ok" />
        </div>
      </DiagramCard>
    );
  }

  return <LivePersistenceTabsDemo />;
}
