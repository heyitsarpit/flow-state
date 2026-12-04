"use client";

import { useMemo, useRef, useState } from "react";
import { FlowProvider, useActorByRef, useView } from "flow-state/react";
import {
  type CardCodeLine,
  CardShell,
  type OutcomeKind,
  StateBox,
  useHydrated,
  usePrefersReducedMotion,
  WireTrack,
} from "./diagram-kit";
import { createLostReplyController } from "./concurrency-machine";

const CODE_LINES: ReadonlyArray<CardCodeLine> = [
  {
    id: "send",
    code: 'const deposit = transaction({ concurrency: "reject", commit }); // → SENDING → DONE',
    tone: "mark",
  },
  {
    id: "unknown",
    code: 'Effect.catchTag("NoResponse", (e) => Outcome.unknown(e)) // → CHECKING',
    tone: "warn",
  },
];

const clientToneFor = (state: string) => {
  if (state === "DONE") return "ok" as const;

  if (state === "CHECKING") return "warn" as const;

  if (state === "SENDING") return "mark" as const;

  return "neutral" as const;
};

const CLIENT_MARK = new Map<string, OutcomeKind>([
  ["DONE", "ok"],
  ["CHECKING", "warn"],
]);

const wireStatusFor = (state: string) => {
  if (state === "SENDING") return "sending" as const;

  if (state === "DONE") return "ok" as const;

  if (state === "CHECKING") return "cut" as const;

  return "idle" as const;
};

function LostReplyStage({
  state,
  serverCents,
  canCut,
  onCut,
}: {
  readonly state: string;
  readonly serverCents: number;
  readonly canCut: boolean;
  readonly onCut: () => void;
}) {
  let clientMeta = "client";

  if (state === "SENDING") clientMeta = "waiting for reply";
  else if (state === "DONE") clientMeta = "confirmed $500";
  else if (state === "CHECKING") clientMeta = "may have landed";

  return (
    <div className="fs-stage-3col">
      <StateBox
        name={state}
        active
        tone={clientToneFor(state)}
        mark={CLIENT_MARK.get(state)}
        meta={clientMeta}
      />

      <WireTrack
        status={wireStatusFor(state)}
        cutLabel="✂ Cut reply"
        onCut={canCut ? onCut : undefined}
      />

      <StateBox
        name="BANK"
        active={serverCents > 0}
        tone={serverCents > 0 ? "ok" : "neutral"}
        mark={serverCents > 0 ? "ok" : undefined}
        meta={`$${serverCents}`}
      />
    </div>
  );
}

function LiveLostReply({
  controller,
  tick,
  onReset,
}: {
  readonly controller: ReturnType<typeof createLostReplyController>;
  readonly tick: number;
  readonly onReset: () => void;
}) {
  const actor = useActorByRef(controller.ref, {});
  const state = useView(actor, (s) => s.state);

  void tick;

  const serverCents = controller.serverCents;
  const canSend = state === "READY";
  const canCut = state === "SENDING" && controller.canCut;

  let caption =
    "Click Deposit $500, then click the wire mid-flight to see what happens when a reply drops.";

  let activeCodeIds: ReadonlyArray<string> = ["send"];

  if (state === "SENDING") {
    caption = "Bank received $500 and sent a reply — click ✂ Cut reply on the wire to drop it.";
    activeCodeIds = ["send"];
  } else if (state === "DONE") {
    caption = "Reply arrived safely: client moved to DONE (✓) and bank balance is $500.";
    activeCodeIds = ["send"];
  } else if (state === "CHECKING") {
    caption = "Reply dropped mid-wire, so client landed in CHECKING (?) while the bank holds $500.";
    activeCodeIds = ["unknown"];
  }

  return (
    <CardShell
      label="Dropped network reply leaves client in CHECKING while bank committed $500"
      action={{
        label: "Deposit $500",
        disabled: !canSend,
        onClick: () => actor.send(controller.Def.E.Send({ tag: 1, dollars: 500 })),
      }}
      resetDisabled={state === "READY"}
      onReset={onReset}
      codeLines={CODE_LINES}
      activeCodeIds={activeCodeIds}
      caption={caption}
    >
      <LostReplyStage
        state={state}
        serverCents={serverCents}
        canCut={canCut}
        onCut={controller.cutWire}
      />
    </CardShell>
  );
}

function LiveLostReplyHost() {
  const reducedMotion = usePrefersReducedMotion();
  const [runVersion, setRunVersion] = useState(0);
  const [tick, setTick] = useState(0);
  const reducedRef = useRef<boolean>(reducedMotion);
  reducedRef.current = reducedMotion;

  const controller = useMemo(
    () =>
      createLostReplyController(
        runVersion,
        () => (reducedRef.current ? 2400 : 1800),
        () => setTick((n) => n + 1),
      ),
    [runVersion],
  );

  return (
    <FlowProvider key={runVersion} setup={controller.setup}>
      <LiveLostReply
        controller={controller}
        tick={tick}
        onReset={() => setRunVersion((v) => v + 1)}
      />
    </FlowProvider>
  );
}

export function LostReplyCard() {
  const hydrated = useHydrated();

  if (!hydrated) {
    return (
      <CardShell
        label="Dropped network reply leaves client in CHECKING while bank committed $500"
        action={{ label: "Deposit $500", disabled: true, onClick: () => undefined }}
        resetDisabled
        onReset={() => undefined}
        codeLines={CODE_LINES}
        activeCodeIds={["send"]}
        caption="Click Deposit $500, then click the wire mid-flight to see what happens when a reply drops."
      >
        <LostReplyStage state="READY" serverCents={0} canCut={false} onCut={() => undefined} />
      </CardShell>
    );
  }

  return <LiveLostReplyHost />;
}
