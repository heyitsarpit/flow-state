"use client";

import { Option } from "effect";
import { useMemo, useState } from "react";
import { app, check, GuardOutcome, runtimeSetup } from "flow-state";
import { FlowProvider, useActorByRef, useNow, useView } from "flow-state/react";
import {
  CodeStrip,
  DiagramCard,
  EventButton,
  ModeSegmented,
  StateTile,
  useHydrated,
} from "./diagram-kit";
import { ScheduleGridTimeline } from "./schedule-grid-timeline";
import {
  COOLDOWN_CODE,
  COOLDOWN_WINDOW_MS,
  cooldownCardStatus,
  cooldownCodeLines,
  cooldownSummary,
  cooldownRef,
  DEBOUNCE_CODE,
  DEBOUNCE_WINDOW_MS,
  debounceCardStatus,
  debounceCodeLines,
  debounceSummary,
  Debounce,
  DebounceMachine,
  debounceRef,
  dueAtOf,
  type PillRun,
  RetryCooldown,
  RetryCooldownMachine,
  type ScheduleMode,
} from "./schedule-machines";

const debounceWaitTileTone = (isArmed: boolean, hasRestarted: boolean, runCount: number) => {
  if (isArmed) return hasRestarted ? ("warn" as const) : ("mark" as const);

  return runCount > 0 ? ("ok" as const) : ("neutral" as const);
};

const debounceWaitTitle = (isArmed: boolean, runCount: number) => {
  if (isArmed) return "ARMED (1200ms)";

  return runCount > 0 ? "SETTLED" : "IDLE";
};

const cooldownTileTone = (cooling: boolean, hasDenied: boolean, state: string) => {
  if (hasDenied && cooling) return "err" as const;

  return state === "SENDING" ? ("ok" as const) : ("neutral" as const);
};

const remainingFrom = (dueAt: Option.Option<number>, now: Option.Option<number>) =>
  Option.isSome(dueAt) && Option.isSome(now) ? Math.max(0, Math.round(dueAt.value - now.value)) : 0;

const firesAtLabel = (dueAt: Option.Option<number>, originMs: Option.Option<number>) =>
  Option.isSome(dueAt) && Option.isSome(originMs)
    ? `fires at +${Math.round(dueAt.value - originMs.value)}ms`
    : "no active timer";

const quoteText = (text: string) => (text === "" ? '""' : `"${text}"`);

const MODE_OPTIONS = [
  { value: "debounce", label: "Debounce (restartOn)" },
  { value: "cooldown", label: "RetryCooldown (armOn)" },
] as const;

function DebounceTileHost({
  mode,
  onSelectMode,
  onReset,
}: {
  readonly mode: ScheduleMode;
  readonly onSelectMode: (mode: ScheduleMode) => void;
  readonly onReset: () => void;
}) {
  const actor = useActorByRef(debounceRef, {});

  const snap = useView(actor, (s) => ({
    draft: s.memory.draft,
    value: s.memory.value,
    wait: s.schedules.wait,
  }));

  const [originMs, setOriginMs] = useState<number | undefined>(undefined);
  const [runs, setRuns] = useState<ReadonlyArray<PillRun>>([]);
  const [seq, setSeq] = useState(0);

  const dueAt = dueAtOf(Option.fromUndefinedOr(snap.wait));
  const isArmed = dueAt !== undefined;
  const now = useNow("40 millis");

  const syncedRuns = useMemo(() => {
    if (isArmed) return runs;

    return runs.map((run) =>
      run.status === "armed" ? { ...run, status: "settled" as const } : run,
    );
  }, [isArmed, runs]);

  const sendInput = () => {
    const t = now ?? Date.now();
    const base = originMs ?? t;

    if (originMs === undefined) setOriginMs(base);

    const nextId = seq + 1;
    setSeq(nextId);

    setRuns((prev) => [
      ...prev.map((run) =>
        run.status === "armed"
          ? { ...run, status: "restarted" as const, endMs: Math.max(run.startMs + 60, t - base) }
          : run,
      ),
      { id: nextId, startMs: t - base, endMs: t - base + DEBOUNCE_WINDOW_MS, status: "armed" },
    ]);

    actor.send(Debounce.E.Input({ value: `${snap.draft}a` }));
  };

  const hasRestarted = syncedRuns.some((r) => r.status === "restarted");
  const leftMs = remainingFrom(Option.fromUndefinedOr(dueAt), Option.fromNullishOr(now));
  const firesSub = firesAtLabel(Option.fromUndefinedOr(dueAt), Option.fromUndefinedOr(originMs));
  const settledValueTone = snap.value !== "" && !isArmed ? ("ok" as const) : ("neutral" as const);
  const settledValueSub = snap.value !== "" ? "Settle fired ✓" : "updates only after quiet window";

  return (
    <DiagramCard
      status={debounceCardStatus(isArmed, hasRestarted, snap.value)}
      title="Schedules & Guards · Debounce (restartOn)"
      summary={debounceSummary(isArmed, leftMs, snap.value)}
      headerRight={
        <button
          type="button"
          className="fs-btn"
          onClick={() => {
            actor.send(Debounce.E.Reset());
            setOriginMs(undefined);
            setRuns([]);
            onReset();
          }}
        >
          Reset
        </button>
      }
      controls={
        <>
          <ModeSegmented label="Mode" value={mode} options={MODE_OPTIONS} onChange={onSelectMode} />
          <div className="fs-kcard-row">
            <span className="fs-control-label">Send event:</span>
            <EventButton label={`Input("${snap.draft}a")`} onClick={sendInput} />
          </div>
        </>
      }
      code={
        <CodeStrip
          title="Debounce schedule"
          lines={DEBOUNCE_CODE}
          activeIds={debounceCodeLines(isArmed, hasRestarted, snap.value)}
        />
      }
      caption={
        <>
          <b>Try it:</b> click <code>Input(...)</code> twice within a second to watch{" "}
          <code>restartOn</code> cancel the old 1200ms pill and start a new one, then wait for{" "}
          <code>E.Settle</code> to commit <code>value</code>.
        </>
      }
    >
      <div className="fs-tile-grid">
        <StateTile
          kicker="memory.draft"
          value={quoteText(snap.draft)}
          tone={isArmed ? "mark" : "neutral"}
          sub={isArmed ? `${leftMs}ms remaining` : "waiting for Input()"}
        />
        <StateTile
          kicker="schedules.wait"
          value={debounceWaitTitle(isArmed, syncedRuns.length)}
          tone={debounceWaitTileTone(isArmed, hasRestarted, syncedRuns.length)}
          sub={firesSub}
          reason={isArmed && hasRestarted ? "restartOn slid window" : undefined}
          reasonTone="warn"
        />
        <StateTile
          kicker="memory.value (settled)"
          value={quoteText(snap.value)}
          tone={settledValueTone}
          sub={settledValueSub}
        />
      </div>

      <ScheduleGridTimeline
        mode="debounce"
        runs={syncedRuns}
        originMs={originMs ?? 0}
        isArmed={isArmed}
      />
    </DiagramCard>
  );
}

function LiveCooldownDemo({
  mode,
  onSelectMode,
  onReset,
}: {
  readonly mode: ScheduleMode;
  readonly onSelectMode: (mode: ScheduleMode) => void;
  readonly onReset: () => void;
}) {
  const actor = useActorByRef(cooldownRef, {});
  const snap = useView(actor, (s) => s);
  const now = useNow("40 millis");

  const [originMs, setOriginMs] = useState<number | undefined>(undefined);
  const [runs, setRuns] = useState<ReadonlyArray<PillRun>>([]);
  const [seq, setSeq] = useState(0);
  const [deniedCode, setDeniedCode] = useState<string | undefined>(undefined);

  const dueAt = dueAtOf(Option.fromUndefinedOr(snap.schedules.cooldown));
  const isArmed = dueAt !== undefined;
  const leftMs = remainingFrom(Option.fromUndefinedOr(dueAt), Option.fromNullishOr(now));

  const syncedRuns = useMemo(() => {
    if (isArmed) return runs;

    return runs.map((run) =>
      run.status === "armed" ? { ...run, status: "settled" as const } : run,
    );
  }, [isArmed, runs]);

  const sendFailed = () => {
    const t = now ?? Date.now();
    const base = originMs ?? t;

    if (originMs === undefined) setOriginMs(base);

    const nextId = seq + 1;
    setSeq(nextId);
    setDeniedCode(undefined);

    setRuns((prev) => [
      ...prev.map((run) =>
        run.status === "armed"
          ? { ...run, status: "restarted" as const, endMs: Math.max(run.startMs + 60, t - base) }
          : run,
      ),
      { id: nextId, startMs: t - base, endMs: t - base + COOLDOWN_WINDOW_MS, status: "armed" },
    ]);

    actor.send(RetryCooldown.E.Failed());
  };

  const sendRetry = () => {
    const guardCheck = check(snap, RetryCooldown.E.Retry());

    if (GuardOutcome.$is("Denied")(guardCheck)) {
      setDeniedCode(guardCheck.reasons[0]?.code ?? "CoolingDown");
      actor.send(RetryCooldown.E.Retry());

      return;
    }

    setDeniedCode(undefined);
    actor.send(RetryCooldown.E.Retry());
  };

  const hasDenied = deniedCode !== undefined;

  return (
    <DiagramCard
      status={cooldownCardStatus(snap.memory.cooling, hasDenied, snap.state)}
      title="Schedules & Guards · RetryCooldown (armOn)"
      summary={cooldownSummary(snap.memory.cooling, leftMs, snap.state)}
      headerRight={
        <button
          type="button"
          className="fs-btn"
          onClick={() => {
            actor.send(RetryCooldown.E.Reset());
            setOriginMs(undefined);
            setRuns([]);
            setDeniedCode(undefined);
            onReset();
          }}
        >
          Reset
        </button>
      }
      controls={
        <>
          <ModeSegmented label="Mode" value={mode} options={MODE_OPTIONS} onChange={onSelectMode} />
          <div className="fs-kcard-row">
            <span className="fs-control-label">Send event:</span>
            <EventButton label="Failed()" onClick={sendFailed} />
            <EventButton label="Retry()" disabled={snap.state === "SENDING"} onClick={sendRetry} />
          </div>
        </>
      }
      code={
        <CodeStrip
          title="RetryCooldown + deny()"
          lines={COOLDOWN_CODE}
          activeIds={cooldownCodeLines(snap.memory.cooling, hasDenied, snap.state)}
        />
      }
      caption={
        <>
          <b>Try it:</b> click <code>Failed()</code> then immediately click <code>Retry()</code> to
          see real guard refusal <code>deny(&quot;CoolingDown&quot;)</code> until the 3000ms timer
          fires <code>E.Cooled</code>.
        </>
      }
    >
      <div className="fs-tile-grid">
        <StateTile
          kicker="RetryCooldown.state"
          value={snap.state}
          tone={cooldownTileTone(snap.memory.cooling, hasDenied, snap.state)}
          sub={`attempts: ${snap.memory.attempts}`}
          reason={
            deniedCode !== undefined && snap.memory.cooling
              ? `deny("${deniedCode}") · ${leftMs}ms left`
              : undefined
          }
          reasonTone="err"
        />
        <StateTile
          kicker="memory.cooling"
          value={String(snap.memory.cooling)}
          tone={snap.memory.cooling ? "warn" : "ok"}
          sub={isArmed ? `${leftMs}ms until E.Cooled` : "guard allows Retry()"}
        />
      </div>

      <ScheduleGridTimeline
        mode="cooldown"
        runs={syncedRuns}
        originMs={originMs ?? 0}
        isArmed={isArmed}
      />
    </DiagramCard>
  );
}

function LiveScheduleHost() {
  const [mode, setMode] = useState<ScheduleMode>("debounce");
  const [runVersion, setRunVersion] = useState(0);

  const setup = useMemo(
    () =>
      runtimeSetup({
        app: app({
          id: `docs-schedules-${mode}-${runVersion}`,
          machines: { debounce: DebounceMachine, cooldown: RetryCooldownMachine },
        }),
      }),
    [mode, runVersion],
  );

  return (
    <FlowProvider key={`${mode}-${runVersion}`} setup={setup}>
      {mode === "debounce" ? (
        <DebounceTileHost
          mode={mode}
          onSelectMode={(next) => {
            setMode(next);
            setRunVersion((v) => v + 1);
          }}
          onReset={() => setRunVersion((v) => v + 1)}
        />
      ) : (
        <LiveCooldownDemo
          mode={mode}
          onSelectMode={(next) => {
            setMode(next);
            setRunVersion((v) => v + 1);
          }}
          onReset={() => setRunVersion((v) => v + 1)}
        />
      )}
    </FlowProvider>
  );
}

export function ScheduleTimelineDemo() {
  const hydrated = useHydrated();

  if (!hydrated) {
    return (
      <DiagramCard
        status="idle"
        title="Schedules & Guards · Debounce (restartOn)"
        summary="Send Input() to arm a real 1200ms restartOn schedule on Flow State's clock."
        headerRight={
          <button type="button" className="fs-btn" disabled>
            Reset
          </button>
        }
        controls={
          <>
            <ModeSegmented
              label="Mode"
              value="debounce"
              options={MODE_OPTIONS}
              onChange={() => {}}
            />
            <div className="fs-kcard-row">
              <span className="fs-control-label">Send event:</span>
              <EventButton label='Input("a")' disabled onClick={() => {}} />
            </div>
          </>
        }
        code={<CodeStrip title="Debounce schedule" lines={DEBOUNCE_CODE} activeIds={["head"]} />}
        caption={
          <>
            <b>Try it:</b> click <code>Input(...)</code> twice within a second to watch{" "}
            <code>restartOn</code> cancel the old 1200ms pill and start a new one, then wait for{" "}
            <code>E.Settle</code> to commit <code>value</code>.
          </>
        }
      >
        <div className="fs-tile-grid">
          <StateTile kicker="memory.draft" value='""' sub="waiting for Input()" />
          <StateTile kicker="schedules.wait" value="IDLE" sub="no active timer" />
          <StateTile kicker="memory.value (settled)" value='""' sub="updates after quiet window" />
        </div>
        <ScheduleGridTimeline mode="debounce" runs={[]} originMs={0} isArmed={false} />
      </DiagramCard>
    );
  }

  return <LiveScheduleHost />;
}
