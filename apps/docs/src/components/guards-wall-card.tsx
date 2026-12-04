"use client";

import { Schema } from "effect";
import { useMemo, useState } from "react";
import {
  actorRef,
  app,
  definition,
  deny,
  GuardOutcome,
  check,
  machine,
  runtimeSetup,
} from "flow-state";
import { FlowProvider, useActorByRef, useView } from "flow-state/react";
import { type CardCodeLine, CardShell, OutcomeMark, StateBox, useHydrated } from "./diagram-kit";

const Door = definition({
  id: "DocsCard/Door",
  states: ["LOCKED", "OPEN"],
  events: { Enter: { code: Schema.String } },
  memory: {},
});

const DoorMachine = machine(Door, ({ S }) => ({
  default: S.LOCKED,
  states: {
    LOCKED: {
      on: {
        Enter: {
          guard: [({ event }) => event.code === "1234" || deny("WrongCode")],
          target: S.OPEN,
        },
      },
    },
    OPEN: {},
  },
}));

const doorRef = actorRef(DoorMachine, "door");

const CODE_LINES: ReadonlyArray<CardCodeLine> = [
  {
    id: "guard",
    code: 'Enter: { guard: [({ event }) => event.code === "1234" || deny("WrongCode")],',
    tone: "err",
  },
  {
    id: "target",
    code: "  target: S.OPEN }",
    tone: "ok",
  },
];

function GuardsWallStage({
  state,
  deniedReason,
  nextCode,
}: {
  readonly state: string;
  readonly deniedReason: string | undefined;
  readonly nextCode: string;
}) {
  let wallStatus: "ready" | "denied" | "open" = "ready";

  if (state === "OPEN") wallStatus = "open";
  else if (deniedReason !== undefined) wallStatus = "denied";

  return (
    <div className="fs-stage-3col">
      <StateBox
        name="LOCKED"
        active={state === "LOCKED"}
        tone={deniedReason !== undefined && state === "LOCKED" ? "err" : "neutral"}
        mark={deniedReason !== undefined && state === "LOCKED" ? "err" : undefined}
        meta={state === "LOCKED" ? `trying "${nextCode}"` : "passed"}
      />

      <div className="fs-wall" data-status={wallStatus}>
        <div className="fs-wall-bar" aria-hidden="true" />
        <div className="fs-wall-label">
          {wallStatus === "denied" && (
            <>
              <OutcomeMark kind="err" compact />
              <span>{deniedReason}</span>
            </>
          )}
          {wallStatus === "open" && (
            <>
              <OutcomeMark kind="ok" compact />
              <span>allowed</span>
            </>
          )}
          {wallStatus === "ready" && <span>guard: code === &quot;1234&quot;</span>}
        </div>
      </div>

      <StateBox
        name="OPEN"
        active={state === "OPEN"}
        tone="ok"
        mark={state === "OPEN" ? "ok" : undefined}
      />
    </div>
  );
}

function LiveGuardsWall({ onReset }: { readonly onReset: () => void }) {
  const actor = useActorByRef(doorRef, {});
  const snapshot = useView(actor, (snap) => snap);
  const [deniedReason, setDeniedReason] = useState<string | undefined>(undefined);
  const [attemptIndex, setAttemptIndex] = useState(0);

  const nextCode = attemptIndex === 0 ? "0000" : "1234";
  const isOpen = snapshot.state === "OPEN";

  const submitCode = () => {
    if (isOpen) return;

    const event = Door.E.Enter({ code: nextCode });
    const outcome = check(snapshot, event);

    if (GuardOutcome.$is("Denied")(outcome)) {
      setDeniedReason(outcome.reasons[0]?.code ?? "WrongCode");
      actor.send(event);
      setAttemptIndex(1);

      return;
    }

    setDeniedReason(undefined);
    actor.send(event);
  };

  let caption =
    'Door is LOCKED — click Submit code ("0000") to watch the guard refuse the wrong PIN.';

  let activeCodeIds = ["guard"];

  if (isOpen) {
    caption = 'Enter("1234") passed the guard check, so Door transitioned to OPEN (✓).';
    activeCodeIds = ["target"];
  } else if (deniedReason !== undefined) {
    caption =
      'Guard refused Enter("0000") with deny("WrongCode") — click Submit code ("1234") next.';
    activeCodeIds = ["guard"];
  }

  return (
    <CardShell
      label="Guard wall blocking WrongCode and allowing valid code"
      action={{
        label: isOpen ? 'Code "1234" ✓' : `Submit code ("${nextCode}")`,
        disabled: isOpen,
        onClick: submitCode,
      }}
      resetDisabled={!isOpen && deniedReason === undefined}
      onReset={onReset}
      codeLines={CODE_LINES}
      activeCodeIds={activeCodeIds}
      caption={caption}
    >
      <GuardsWallStage state={snapshot.state} deniedReason={deniedReason} nextCode={nextCode} />
    </CardShell>
  );
}

function LiveGuardsHost() {
  const [version, setVersion] = useState(0);

  const setup = useMemo(
    () =>
      runtimeSetup({
        app: app({ id: `docs-guards-card-${version}`, machines: { door: DoorMachine } }),
      }),
    [version],
  );

  return (
    <FlowProvider key={version} setup={setup}>
      <LiveGuardsWall onReset={() => setVersion((v) => v + 1)} />
    </FlowProvider>
  );
}

export function GuardsWallCard() {
  const hydrated = useHydrated();

  if (!hydrated) {
    return (
      <CardShell
        label="Guard wall blocking WrongCode and allowing valid code"
        action={{ label: 'Submit code ("0000")', disabled: true, onClick: () => undefined }}
        resetDisabled
        onReset={() => undefined}
        codeLines={CODE_LINES}
        activeCodeIds={["guard"]}
        caption='Door is LOCKED — click Submit code ("0000") to watch the guard refuse the wrong PIN.'
      >
        <GuardsWallStage state="LOCKED" deniedReason={undefined} nextCode="0000" />
      </CardShell>
    );
  }

  return <LiveGuardsHost />;
}
