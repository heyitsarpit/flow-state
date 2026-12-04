"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { FlowProvider, useActorByRef, useView } from "flow-state/react";
import {
  type CardCodeLine,
  CardShell,
  type OutcomeKind,
  OutcomeMark,
  useHydrated,
  usePrefersReducedMotion,
} from "./diagram-kit";
import {
  createLanesController,
  LANES,
  type Lane,
  type LaneAttempt,
  type LaneAttemptStatus,
} from "./concurrency-machine";

const CODE_LINES: ReadonlyArray<CardCodeLine> = [
  {
    id: "lane",
    code: 'concurrency: "reject" | "latest" | "serialize" | "cancel",',
    tone: "mark",
  },
  {
    id: "ending",
    code: "notSent: E.Busy // reject skips off-wire; latest/cancel replace; serialize queues",
    tone: "ok",
  },
];

const ATTEMPT_MARK: Partial<Record<LaneAttemptStatus, OutcomeKind>> = {
  ok: "ok",
  err: "err",
  notSent: "notSent",
};

const formatDollars = (amount: number) => `$${amount.toLocaleString("en-US")}`;

type LaneRowProps = {
  readonly lane: Lane;
  readonly refTarget: ReturnType<typeof createLanesController>["lanes"][Lane]["ref"];
  readonly attempts: ReadonlyArray<LaneAttempt>;
};

function LaneRow({ lane, refTarget, attempts }: LaneRowProps) {
  const actor = useActorByRef(refTarget, {});
  const total = useView(actor, (s) => s.memory.confirmedDollars);

  return (
    <div className="fs-lane-row">
      <span className="fs-lane-name">{lane}</span>
      <div className="fs-lane-track">
        <span className="fs-lane-rail" aria-hidden="true" />
        {attempts.map((attempt) => {
          const mark = ATTEMPT_MARK[attempt.status];

          return (
            <span key={attempt.tag} className="fs-attempt-pill" data-status={attempt.status}>
              #{attempt.tag}
              {mark !== undefined && <OutcomeMark kind={mark} compact />}
              {attempt.status === "queued" && <span>wait</span>}
            </span>
          );
        })}
      </div>
      <span className="fs-lane-total">{formatDollars(total)}</span>
    </div>
  );
}

function StaticLanesStage() {
  return (
    <div className="fs-lanes">
      {LANES.map((lane) => (
        <div key={lane} className="fs-lane-row">
          <span className="fs-lane-name">{lane}</span>
          <div className="fs-lane-track">
            <span className="fs-lane-rail" aria-hidden="true" />
          </div>
          <span className="fs-lane-total">$0</span>
        </div>
      ))}
    </div>
  );
}

function LiveWritesLanes({
  runVersion,
  onReset,
}: {
  readonly runVersion: number;
  readonly onReset: () => void;
}) {
  const reducedMotion = usePrefersReducedMotion();
  const [tick, setTick] = useState(0);
  const [bursting, setBursting] = useState(false);
  const burstTimersRef = useRef<Array<number>>([]);
  const reducedRef = useRef<boolean>(reducedMotion);
  reducedRef.current = reducedMotion;

  const gapMs = reducedMotion ? 45 : 95;

  const controller = useMemo(
    () =>
      createLanesController(
        runVersion,
        () => (reducedRef.current ? 220 : 460),
        () => setTick((n) => n + 1),
      ),
    [runVersion],
  );

  void tick;

  useEffect(
    () => () => {
      for (const timer of burstTimersRef.current) window.clearTimeout(timer);
    },
    [],
  );

  return (
    <FlowProvider key={runVersion} setup={controller.setup}>
      <LiveWritesLanesInner
        controller={controller}
        gapMs={gapMs}
        bursting={bursting}
        setBursting={setBursting}
        burstTimersRef={burstTimersRef}
        onReset={onReset}
      />
    </FlowProvider>
  );
}

function LiveWritesLanesInner({
  controller,
  gapMs,
  bursting,
  setBursting,
  burstTimersRef,
  onReset,
}: {
  readonly controller: ReturnType<typeof createLanesController>;
  readonly gapMs: number;
  readonly bursting: boolean;
  readonly setBursting: (next: boolean) => void;
  readonly burstTimersRef: { current: Array<number> };
  readonly onReset: () => void;
}) {
  const rejectActor = useActorByRef(controller.lanes.reject.ref, {});
  const latestActor = useActorByRef(controller.lanes.latest.ref, {});
  const serializeActor = useActorByRef(controller.lanes.serialize.ref, {});
  const cancelActor = useActorByRef(controller.lanes.cancel.ref, {});

  const [seq, setSeq] = useState(0);

  const actorsByLane = {
    reject: rejectActor,
    latest: latestActor,
    serialize: serializeActor,
    cancel: cancelActor,
  } as const;

  const defsByLane = {
    reject: controller.lanes.reject.Def,
    latest: controller.lanes.latest.Def,
    serialize: controller.lanes.serialize.Def,
    cancel: controller.lanes.cancel.Def,
  } as const;

  const rejectAttempts = controller.getAttempts("reject");
  const latestAttempts = controller.getAttempts("latest");
  const serializeAttempts = controller.getAttempts("serialize");
  const cancelAttempts = controller.getAttempts("cancel");

  const allAttempts = [
    ...rejectAttempts,
    ...latestAttempts,
    ...serializeAttempts,
    ...cancelAttempts,
  ];

  const anyBusy =
    bursting || allAttempts.some((item) => item.status === "sending" || item.status === "queued");

  const hasRun = allAttempts.length > 0;

  const clearTimers = () => {
    for (const timer of burstTimersRef.current) window.clearTimeout(timer);
    burstTimersRef.current = [];
  };

  const sendOne = (tag: number) => {
    controller.noteClick(tag);

    for (const lane of LANES) {
      actorsByLane[lane].send(defsByLane[lane].E.Send({ tag, dollars: 500 }));
    }
  };

  const clickThreeFast = () => {
    if (anyBusy) return;

    clearTimers();
    setBursting(true);
    const startTag = seq + 1;
    setSeq(startTag + 2);

    sendOne(startTag);

    burstTimersRef.current.push(
      window.setTimeout(() => sendOne(startTag + 1), gapMs),
      window.setTimeout(() => {
        sendOne(startTag + 2);
        setBursting(false);
      }, gapMs * 2),
    );
  };

  let caption = "Click 3× fast to send three $500 deposits across all four lanes at once.";
  let activeCodeIds = ["lane"];

  if (anyBusy) {
    caption = "Three deposits are racing across reject, latest, serialize, and cancel.";
    activeCodeIds = ["lane"];
  } else if (hasRun) {
    caption =
      "Reject skipped extras (⊘), latest replaced the queued one (✗), serialize ran all three (✓), and cancel interrupted earlier flights (✗).";
    activeCodeIds = ["ending"];
  }

  return (
    <CardShell
      label="Four concurrency lanes compared on three fast deposits"
      action={{
        label: "Click 3× fast",
        disabled: anyBusy,
        onClick: clickThreeFast,
      }}
      resetDisabled={!hasRun}
      onReset={() => {
        clearTimers();
        setBursting(false);
        onReset();
      }}
      codeLines={CODE_LINES}
      activeCodeIds={activeCodeIds}
      caption={caption}
    >
      <div className="fs-lanes">
        <LaneRow lane="reject" refTarget={controller.lanes.reject.ref} attempts={rejectAttempts} />
        <LaneRow lane="latest" refTarget={controller.lanes.latest.ref} attempts={latestAttempts} />
        <LaneRow
          lane="serialize"
          refTarget={controller.lanes.serialize.ref}
          attempts={serializeAttempts}
        />
        <LaneRow lane="cancel" refTarget={controller.lanes.cancel.ref} attempts={cancelAttempts} />
      </div>
    </CardShell>
  );
}

export function WritesLanesCard() {
  const hydrated = useHydrated();
  const [runVersion, setRunVersion] = useState(0);

  if (!hydrated) {
    return (
      <CardShell
        label="Four concurrency lanes compared on three fast deposits"
        action={{ label: "Click 3× fast", disabled: true, onClick: () => undefined }}
        resetDisabled
        onReset={() => undefined}
        codeLines={CODE_LINES}
        activeCodeIds={["lane"]}
        caption="Click 3× fast to send three $500 deposits across all four lanes at once."
      >
        <StaticLanesStage />
      </CardShell>
    );
  }

  return <LiveWritesLanes runVersion={runVersion} onReset={() => setRunVersion((v) => v + 1)} />;
}
