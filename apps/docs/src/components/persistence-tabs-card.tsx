"use client";

import { Exit, Option } from "effect";
import { useEffect, useMemo, useRef, useState } from "react";
import { type Runtime, runtimeSetup } from "flow-state";
import { FlowProvider, useActorByRef, useView } from "flow-state/react";
import { type CardCodeLine, CardShell, StateBox, useHydrated } from "./diagram-kit";
import {
  Cart,
  cartRef,
  createObservableStoreLayer,
  hasNavigatorLocks,
  runBoundaryExit,
  Search,
  searchRef,
  shopApp,
  type StoreSnapshot,
} from "./persistence-shop";

type ShopRuntime = Runtime<never, typeof shopApp>;

const CODE_LINES: ReadonlyArray<CardCodeLine> = [
  {
    id: "persist",
    code: "Cart = definition({ persist: true, ... }) // restored via Store",
    tone: "ok",
  },
  {
    id: "ephemeral",
    code: "Search = definition({ ... }) // ephemeral · Tab 2 skips persistence",
    tone: "warn",
  },
];

function TabLiveView({
  title,
  primary,
  reloaded,
}: {
  readonly title: string;
  readonly primary: boolean;
  readonly reloaded: boolean;
}) {
  const cart = useActorByRef(cartRef, {});
  const search = useActorByRef(searchRef, {});
  const skus = useView(cart, (s) => s.memory.skus);
  const text = useView(search, (s) => s.memory.text);

  const cartLabel = skus.length > 0 ? `[${skus.join(", ")}]` : "[]";
  const searchLabel = text === "" ? '""' : `"${text}"`;

  let tone: "ok" | "warn" | "mark" = primary ? "mark" : "warn";

  if (primary && reloaded) tone = "ok";

  const meta = primary
    ? `Cart ${cartLabel} · Search ${searchLabel}`
    : `Cart ${cartLabel} · no persistence`;

  return (
    <StateBox
      name={title}
      active={primary}
      tone={tone}
      dashed={!primary}
      mark={primary && reloaded ? "ok" : undefined}
      meta={meta}
    />
  );
}

function PersistenceStaticStage() {
  return (
    <div className="fs-stage-3col">
      <StateBox name="TAB 1 · OWNER" active tone="mark" meta='Cart [tea] · Search "matcha"' />
      <StateBox name="STORE" tone="ok" meta="saved [tea]" />
      <StateBox name="TAB 2" dashed tone="warn" meta="Cart [] · no persistence" />
    </div>
  );
}

function PersistenceLiveStage({
  tab1Runtime,
  tab2Runtime,
  storeSnap,
  reloaded,
  busy,
}: {
  readonly tab1Runtime: ShopRuntime | undefined;
  readonly tab2Runtime: ShopRuntime | undefined;
  readonly storeSnap: StoreSnapshot;
  readonly reloaded: boolean;
  readonly busy: boolean;
}) {
  if (!busy && (tab1Runtime === undefined || tab2Runtime === undefined)) {
    return <PersistenceStaticStage />;
  }

  const storeTone = storeSnap.keys.length > 0 ? "ok" : "neutral";
  const storeMark = reloaded ? "ok" : undefined;

  return (
    <div className="fs-stage-3col">
      {tab1Runtime !== undefined ? (
        <FlowProvider runtime={tab1Runtime}>
          <TabLiveView title="TAB 1 · OWNER" primary reloaded={reloaded} />
        </FlowProvider>
      ) : (
        <StateBox name="TAB 1 · OWNER" meta="reloading..." />
      )}

      <StateBox
        name="STORE"
        tone={storeTone}
        mark={storeMark}
        meta={`saved ${storeSnap.rawPreview}`}
      />

      {tab2Runtime !== undefined ? (
        <FlowProvider runtime={tab2Runtime}>
          <TabLiveView title="TAB 2" primary={false} reloaded={false} />
        </FlowProvider>
      ) : (
        <StateBox name="TAB 2" dashed tone="warn" meta="Cart [] · no persistence" />
      )}
    </div>
  );
}

function LivePersistenceTabs({
  version,
  onReset,
}: {
  readonly version: number;
  readonly onReset: () => void;
}) {
  const [storeSnap, setStoreSnap] = useState<StoreSnapshot>({ keys: [], rawPreview: "[]" });
  const [reloaded, setReloaded] = useState(false);
  const [busy, setBusy] = useState(false);

  const storeLayer = useMemo(() => createObservableStoreLayer(setStoreSnap), []);

  const persistedSetup = useMemo(
    () =>
      runtimeSetup({
        app: shopApp,
        scope: `docs-tabs-${version}`,
        persistence: { captureMs: 0 },
        services: storeLayer,
      }),
    [storeLayer, version],
  );

  const isolatedSetup = useMemo(() => runtimeSetup({ app: shopApp }), []);

  const [tab1Runtime, setTab1Runtime] = useState<ShopRuntime | undefined>(undefined);
  const [tab2Runtime, setTab2Runtime] = useState<ShopRuntime | undefined>(undefined);

  const mountedRef = useRef<boolean>(true);
  const tab1Ref = useRef<ShopRuntime | undefined>(undefined);
  const tab2Ref = useRef<ShopRuntime | undefined>(undefined);

  useEffect(() => {
    mountedRef.current = true;
    const lifecycle = { active: true };
    const isCancelled = () => !lifecycle.active || !mountedRef.current;

    const bootBoth = async () => {
      const rt1 = persistedSetup.construct();
      tab1Ref.current = rt1;
      await runBoundaryExit(rt1.ready());

      if (isCancelled()) {
        tab1Ref.current = undefined;
        await runBoundaryExit(rt1.dispose());

        return;
      }

      const cart = rt1.ensureActor(cartRef);
      const search = rt1.ensureActor(searchRef);
      const cartSnap = cart.getSnapshot();

      if (Option.isNone(cartSnap) || cartSnap.value.memory.skus.length === 0) {
        cart.send(Cart.E.Add({ sku: "tea" }));
      }

      search.send(Search.E.Type({ text: "matcha" }));

      const rt2 = hasNavigatorLocks() ? persistedSetup.construct() : isolatedSetup.construct();
      tab2Ref.current = rt2;
      await runBoundaryExit(rt2.ready());

      if (isCancelled()) {
        tab2Ref.current = undefined;
        tab1Ref.current = undefined;
        await runBoundaryExit(rt2.dispose());
        await runBoundaryExit(rt1.dispose());

        return;
      }

      setTab1Runtime(rt1);
      setTab2Runtime(rt2);
    };

    void bootBoth();

    return () => {
      lifecycle.active = false;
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
  }, [persistedSetup, isolatedSetup]);

  const isUnmounted = () => !mountedRef.current;

  const reloadTab1 = async () => {
    const prevRt = tab1Ref.current;

    if (busy || prevRt === undefined) return;

    setBusy(true);
    tab1Ref.current = undefined;
    setTab1Runtime(undefined);

    try {
      await runBoundaryExit(prevRt.dispose());

      if (isUnmounted()) return;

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
        setReloaded(true);
      } else {
        await runBoundaryExit(nextRt.dispose());
        tab1Ref.current = undefined;
        setTab1Runtime(undefined);
      }
    } finally {
      if (!isUnmounted()) setBusy(false);
    }
  };

  const ready = tab1Runtime !== undefined && tab2Runtime !== undefined;
  const actionLabel = busy ? "Reloading..." : "Reload Tab 1";
  const activeCodeIds = reloaded ? ["persist", "ephemeral"] : ["persist"];

  const caption = reloaded
    ? 'Tab 1 reloaded: persisted Cart restored [tea] from Store (✓), ephemeral Search reset to "", and Tab 2 stayed isolated.'
    : 'Tab 1 owns Store (Cart [tea], Search "matcha"); Tab 2 runs isolated without persistence.';

  return (
    <CardShell
      label="Two browser tabs sharing one persistence store"
      action={{
        label: actionLabel,
        disabled: busy || !ready,
        onClick: () => void reloadTab1(),
      }}
      resetDisabled={!reloaded || busy}
      onReset={onReset}
      codeLines={CODE_LINES}
      activeCodeIds={activeCodeIds}
      caption={caption}
    >
      <PersistenceLiveStage
        tab1Runtime={tab1Runtime}
        tab2Runtime={tab2Runtime}
        storeSnap={storeSnap}
        reloaded={reloaded}
        busy={busy}
      />
    </CardShell>
  );
}

function LivePersistenceHost() {
  const [version, setVersion] = useState(0);

  return (
    <LivePersistenceTabs key={version} version={version} onReset={() => setVersion((v) => v + 1)} />
  );
}

export function PersistenceTabsCard() {
  const hydrated = useHydrated();

  if (!hydrated) {
    return (
      <CardShell
        label="Two browser tabs sharing one persistence store"
        action={{ label: "Reload Tab 1", disabled: true, onClick: () => undefined }}
        resetDisabled
        onReset={() => undefined}
        codeLines={CODE_LINES}
        activeCodeIds={["persist"]}
        caption='Tab 1 owns Store (Cart [tea], Search "matcha"); Tab 2 runs isolated without persistence.'
      >
        <PersistenceStaticStage />
      </CardShell>
    );
  }

  return <LivePersistenceHost />;
}
