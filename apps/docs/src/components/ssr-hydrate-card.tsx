"use client";

import { Schema } from "effect";
import { useEffect, useMemo, useRef, useState } from "react";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "flow-state";
import { FlowProvider, Hydrate, useActorByRef, useView } from "flow-state/react";
import { dehydrate, type Hydration } from "flow-state/server";
import { type CardCodeLine, CardShell, OutcomeMark, StateBox, useHydrated } from "./diagram-kit";

const Account = definition({
  id: "DocsCard/ServerAccount",
  states: ["READY"],
  events: { SetBalance: { dollars: Schema.Number } },
  memory: { balance: Flow.initial(Schema.Number, 0) },
});

const AccountMachine = machine(Account, ({ S }) => ({
  default: S.READY,
  states: {
    READY: {
      on: {
        SetBalance: { updateMemory: ({ event }) => ({ balance: event.dollars }) },
      },
    },
  },
}));

const accountRef = actorRef(AccountMachine, "account");

const ssrApp = app({
  id: "docs-ssr-hydrate",
  machines: { account: AccountMachine },
});

const CODE_LINES: ReadonlyArray<CardCodeLine> = [
  {
    id: "dehydrate",
    code: 'const payload = await dehydrate(setup, (rt) => rt.ensureActor(account).send(...), { within: "1 second" });',
    tone: "mark",
  },
  {
    id: "hydrate",
    code: "<FlowProvider setup={setup}><Hydrate payload={payload}><ClientView /></Hydrate></FlowProvider>",
    tone: "ok",
  },
];

function ClientAccountBox() {
  const actor = useActorByRef(accountRef, {});
  const balance = useView(actor, (s) => s.memory.balance);

  return (
    <StateBox
      name="CLIENT"
      active={balance > 0}
      tone={balance > 0 ? "ok" : "neutral"}
      mark={balance > 0 ? "ok" : undefined}
      meta={`balance: $${balance}`}
    />
  );
}

function SsrStaticStage({ payload }: { readonly payload: Hydration<typeof ssrApp> | undefined }) {
  const hasPayload = payload !== undefined;

  return (
    <div className="fs-stage-3col">
      <StateBox name="SERVER" active tone="mark" meta="balance: $500" />

      <div className="fs-wire" data-status={hasPayload ? "ok" : "idle"}>
        <div className="fs-wire-line">
          <span className="fs-wire-rail" aria-hidden="true" />
          <span className="fs-wire-end">
            {hasPayload && <OutcomeMark kind="ok" compact />}
            <span>payload</span>
          </span>
        </div>
      </div>

      {hasPayload ? (
        <ClientAccountBox />
      ) : (
        <StateBox name="CLIENT" meta="balance: $0 (unhydrated)" />
      )}
    </div>
  );
}

function LiveSsrHydrate({
  version,
  onReset,
}: {
  readonly version: number;
  readonly onReset: () => void;
}) {
  const [payload, setPayload] = useState<Hydration<typeof ssrApp> | undefined>(undefined);
  const [hydrating, setHydrating] = useState(false);
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
    };
  }, []);

  const isUnmounted = () => !mountedRef.current;

  const serverSetup = useMemo(
    () => runtimeSetup({ app: ssrApp, scope: `ssr-${version}` }),
    [version],
  );

  const clientSetup = useMemo(
    () => runtimeSetup({ app: ssrApp, scope: `ssr-${version}` }),
    [version],
  );

  const runHydrate = async () => {
    if (hydrating || payload !== undefined) return;

    setHydrating(true);

    try {
      const captured = await dehydrate(
        serverSetup,
        (runtime) => {
          runtime.ensureActor(accountRef).send(Account.E.SetBalance({ dollars: 500 }));
        },
        { within: "1 second" },
      );

      if (isUnmounted()) return;

      setPayload(captured);
    } finally {
      if (!isUnmounted()) setHydrating(false);
    }
  };

  const hydratedNow = payload !== undefined;

  const caption = hydratedNow
    ? "<Hydrate> mounted the server payload on first render — client shows $500 (✓) with zero loading flash."
    : "Server holds $500; click Hydrate to capture the payload via dehydrate and hand it to <Hydrate>.";

  return (
    <CardShell
      label="Server dehydrate payload handed to client Hydrate boundary"
      action={{
        label: hydratedNow ? "Hydrated ✓" : "Hydrate",
        disabled: hydrating || hydratedNow,
        onClick: () => void runHydrate(),
      }}
      resetDisabled={!hydratedNow || hydrating}
      onReset={onReset}
      codeLines={CODE_LINES}
      activeCodeIds={hydratedNow ? ["dehydrate", "hydrate"] : ["dehydrate"]}
      caption={caption}
    >
      {hydratedNow ? (
        <FlowProvider key={version} setup={clientSetup}>
          <Hydrate payload={payload}>
            <SsrStaticStage payload={payload} />
          </Hydrate>
        </FlowProvider>
      ) : (
        <SsrStaticStage payload={undefined} />
      )}
    </CardShell>
  );
}

function LiveSsrHost() {
  const [version, setVersion] = useState(0);

  return (
    <LiveSsrHydrate key={version} version={version} onReset={() => setVersion((v) => v + 1)} />
  );
}

export function SsrHydrateCard() {
  const hydrated = useHydrated();

  if (!hydrated) {
    return (
      <CardShell
        label="Server dehydrate payload handed to client Hydrate boundary"
        action={{ label: "Hydrate", disabled: true, onClick: () => undefined }}
        resetDisabled
        onReset={() => undefined}
        codeLines={CODE_LINES}
        activeCodeIds={["dehydrate"]}
        caption="Server holds $500; click Hydrate to capture the payload via dehydrate and hand it to <Hydrate>."
      >
        <SsrStaticStage payload={undefined} />
      </CardShell>
    );
  }

  return <LiveSsrHost />;
}
