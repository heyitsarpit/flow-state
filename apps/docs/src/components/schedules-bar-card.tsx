"use client";

import { Option } from "effect";
import { useMemo, useState } from "react";
import { app, runtimeSetup } from "flow-state";
import { FlowProvider, useActorByRef, useNow, useView } from "flow-state/react";
import {
  type CardCodeLine,
  CardShell,
  DrainingBar,
  StateBox,
  useHydrated,
  usePrefersReducedMotion,
} from "./diagram-kit";
import {
  DEBOUNCE_WINDOW_MS,
  Debounce,
  DebounceMachine,
  debounceRef,
  dueAtOf,
} from "./schedule-machines";

const CODE_LINES: ReadonlyArray<CardCodeLine> = [
  {
    id: "wait",
    code: 'wait: { schedule: "300 millis", restartOn: ({ memory }) => memory.presses, send: E.Settle }',
    tone: "mark",
  },
  {
    id: "settle",
    code: "Settle: { updateMemory: ({ memory }) => ({ settledCount: memory.presses }) }",
    tone: "ok",
  },
];

function SchedulesStage({
  presses,
  settledCount,
  isArmed,
  remainingMs,
}: {
  readonly presses: number;
  readonly settledCount: number;
  readonly isArmed: boolean;
  readonly remainingMs: number;
}) {
  const hasSettled = !isArmed && settledCount > 0;

  let meta = "idle — waiting for key press";

  if (isArmed) meta = `key ×${presses} — draining`;
  else if (hasSettled) meta = `settled key ×${settledCount}`;

  let tone: "neutral" | "mark" | "ok" = "neutral";

  if (isArmed) tone = "mark";
  else if (hasSettled) tone = "ok";

  return (
    <div style={{ maxWidth: "420px", marginInline: "auto" }}>
      <StateBox
        name="EDITING"
        active
        tone={tone}
        mark={hasSettled ? "ok" : undefined}
        meta={meta}
        bar={
          <DrainingBar
            remainingMs={remainingMs}
            totalMs={DEBOUNCE_WINDOW_MS}
            active={isArmed}
            settled={hasSettled}
          />
        }
      />
    </div>
  );
}

function LiveSchedulesBar({ onReset }: { readonly onReset: () => void }) {
  const actor = useActorByRef(debounceRef, {});
  const reducedMotion = usePrefersReducedMotion();

  const snap = useView(actor, (s) => ({
    presses: s.memory.presses,
    settledCount: s.memory.settledCount,
    wait: s.schedules.wait,
  }));

  const now = useNow(reducedMotion ? "150 millis" : "20 millis");
  const [restarted, setRestarted] = useState(false);

  const dueAt = dueAtOf(Option.fromUndefinedOr(snap.wait));
  const isArmed = dueAt !== undefined;

  const remainingMs =
    dueAt !== undefined && now !== null ? Math.max(0, Math.round(dueAt - now)) : 0;

  const hasSettled = !isArmed && snap.settledCount > 0;

  const pressKey = () => {
    setRestarted(isArmed);
    actor.send(Debounce.E.Press());
  };

  let caption = "Press key to start the 300ms schedule inside EDITING.";
  let activeCodeIds = ["wait"];

  if (isArmed && restarted) {
    caption = "restartOn slid the 300ms bar back to full inside EDITING.";
    activeCodeIds = ["wait"];
  } else if (isArmed) {
    caption = "300ms timer is draining inside EDITING — press again to restart it.";
    activeCodeIds = ["wait"];
  } else if (hasSettled) {
    caption = `300ms elapsed quietly, so E.Settle fired (✓) for key ×${snap.settledCount}.`;
    activeCodeIds = ["settle"];
  }

  return (
    <CardShell
      label="State box with draining 300ms schedule bar inside EDITING"
      action={{ label: "Press key", onClick: pressKey }}
      resetDisabled={snap.presses === 0 && !isArmed}
      onReset={() => {
        setRestarted(false);
        onReset();
      }}
      codeLines={CODE_LINES}
      activeCodeIds={activeCodeIds}
      caption={caption}
    >
      <SchedulesStage
        presses={snap.presses}
        settledCount={snap.settledCount}
        isArmed={isArmed}
        remainingMs={remainingMs}
      />
    </CardShell>
  );
}

function LiveSchedulesHost() {
  const [version, setVersion] = useState(0);

  const setup = useMemo(
    () =>
      runtimeSetup({
        app: app({ id: `docs-schedules-card-${version}`, machines: { debounce: DebounceMachine } }),
      }),
    [version],
  );

  return (
    <FlowProvider key={version} setup={setup}>
      <LiveSchedulesBar onReset={() => setVersion((v) => v + 1)} />
    </FlowProvider>
  );
}

export function SchedulesBarCard() {
  const hydrated = useHydrated();

  if (!hydrated) {
    return (
      <CardShell
        label="State box with draining 300ms schedule bar inside EDITING"
        action={{ label: "Press key", disabled: true, onClick: () => undefined }}
        resetDisabled
        onReset={() => undefined}
        codeLines={CODE_LINES}
        activeCodeIds={["wait"]}
        caption="Press key to start the 300ms schedule inside EDITING."
      >
        <SchedulesStage presses={0} settledCount={0} isArmed={false} remainingMs={0} />
      </CardShell>
    );
  }

  return <LiveSchedulesHost />;
}
