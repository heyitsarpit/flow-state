"use client";

import { useMemo, useState } from "react";
import { actorRef, app, definition, machine, runtimeSetup } from "flow-state";
import { FlowProvider, handle, useActorByRef, useView } from "flow-state/react";
import { type CardCodeLine, CardShell, StateBox, useHydrated } from "./diagram-kit";

const Switch = definition({
  id: "DocsCard/Switch",
  states: ["OFF", "ON"],
  events: { Flip: {} },
  memory: {},
});

const SwitchMachine = machine(Switch, ({ S }) => ({
  default: S.OFF,
  states: {
    OFF: { on: { Flip: S.ON } },
    ON: { on: { Flip: S.OFF } },
  },
}));

const switchRef = actorRef(SwitchMachine, "switch");

const CODE_LINES: ReadonlyArray<CardCodeLine> = [
  {
    id: "handle",
    code: "const buttonProps = handle(actor, { onClick: Switch.E.Flip() });",
    tone: "mark",
  },
  {
    id: "view",
    code: "const state = useView(actor, (s) => s.state);",
    tone: "ok",
  },
];

function LivePresentation({ onReset }: { readonly onReset: () => void }) {
  const actor = useActorByRef(switchRef, {});
  const state = useView(actor, (s) => s.state);
  const flipProps = handle(actor, { onClick: Switch.E.Flip() });

  const caption =
    state === "ON"
      ? "handle wired the click directly to Switch.E.Flip(), moving the actor to ON (✓)."
      : "Switch starts in OFF — click Flip switch to dispatch Switch.E.Flip() through handle.";

  return (
    <CardShell
      label="Switch machine driven through React handle binding"
      action={{
        label: `Flip switch (${state})`,
        buttonProps: flipProps,
      }}
      resetDisabled={state === "OFF"}
      onReset={onReset}
      codeLines={CODE_LINES}
      activeCodeIds={state === "ON" ? ["handle", "view"] : ["handle"]}
      caption={caption}
    >
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
          gap: "0.75rem",
        }}
      >
        <StateBox name="OFF" active={state === "OFF"} tone="neutral" />
        <StateBox
          name="ON"
          active={state === "ON"}
          tone="ok"
          mark={state === "ON" ? "ok" : undefined}
        />
      </div>
    </CardShell>
  );
}

function LivePresentationHost() {
  const [version, setVersion] = useState(0);

  const setup = useMemo(
    () =>
      runtimeSetup({
        app: app({ id: `docs-presentation-card-${version}`, machines: { switch: SwitchMachine } }),
      }),
    [version],
  );

  return (
    <FlowProvider key={version} setup={setup}>
      <LivePresentation onReset={() => setVersion((v) => v + 1)} />
    </FlowProvider>
  );
}

export function PresentationDemo() {
  const hydrated = useHydrated();

  if (!hydrated) {
    return (
      <CardShell
        label="Switch machine driven through React handle binding"
        action={{ label: "Flip switch (OFF)", disabled: true, onClick: () => undefined }}
        resetDisabled
        onReset={() => undefined}
        codeLines={CODE_LINES}
        activeCodeIds={["handle"]}
        caption="Switch starts in OFF — click Flip switch to dispatch Switch.E.Flip() through handle."
      >
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
            gap: "0.75rem",
          }}
        >
          <StateBox name="OFF" active tone="neutral" />
          <StateBox name="ON" tone="ok" />
        </div>
      </CardShell>
    );
  }

  return <LivePresentationHost />;
}
