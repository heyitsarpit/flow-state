"use client";

import { Option } from "effect";
import { useEffect, useMemo, useRef, useState } from "react";
import { FlowProvider, useActorByRef, useView } from "flow-state/react";
import {
  type AttemptEntry,
  type AttemptStatus,
  buildConcurrencyCodeLines,
  createConcurrencyController,
  type createDepositApp,
  LANE_SUMMARY,
  laneSummaryText,
  type Lane,
} from "./concurrency-machine";
import {
  CodeStrip,
  DiagramCard,
  EventButton,
  ModeSegmented,
  StateTile,
  useHydrated,
} from "./diagram-kit";

const attemptTone = (status: AttemptStatus) => {
  if (status === "done") return "ok" as const;

  if (status === "in-flight") return "mark" as const;

  if (status === "refused" || status === "cancelled") return "err" as const;

  return "warn" as const;
};

const attemptLabel = (status: AttemptStatus) => {
  if (status === "done") return "Outcome.success";

  if (status === "refused") return "Outcome.failure";

  if (status === "unknown") return "Outcome.unknown";

  return status;
};

const cardStatusFor = (state: string, hasInFlight: boolean, hasNotSent: boolean) => {
  if (state === "REFUSED") return "err" as const;

  if (state === "CHECKING") return "warn" as const;

  if (hasInFlight) return "running" as const;

  if (hasNotSent && state === "READY") return "warn" as const;

  if (state === "DONE") return "done" as const;

  return "idle" as const;
};

const clientTileTone = (state: string) => {
  if (state === "DONE") return "ok" as const;

  if (state === "REFUSED") return "err" as const;

  if (state === "CHECKING") return "warn" as const;

  if (state === "SENDING") return "mark" as const;

  return "neutral" as const;
};

const clientTileSub = (state: string, confirmedCents: number, lane: Lane) => {
  if (state === "DONE") return `confirmed: $${(confirmedCents / 100).toFixed(2)}`;

  if (state === "CHECKING") return "may have landed on bank";

  return `lane: "${lane}"`;
};

const activeCodeLines = (_lane: Lane, state: string, entries: ReadonlyArray<AttemptEntry>) => {
  const active: Array<string> = ["concurrency"];
  const last = entries[entries.length - 1];

  if (state === "DONE") active.push("success");
  else if (state === "REFUSED") active.push("failure");
  else if (state === "CHECKING") active.push("unknown", "checking");
  else if (last?.status === "notSent") active.push("notSent");

  return active;
};

const depositStatusReason = (state: string, declinedCode: string) => {
  if (state === "REFUSED") return `Declined({ code: "${declinedCode}" })`;

  if (state === "CHECKING") return "Outcome.unknown → held";

  return undefined;
};

const opsTileTone = (hasInFlight: boolean, hasNotSent: boolean) => {
  if (hasInFlight) return "mark" as const;

  return hasNotSent ? ("warn" as const) : ("neutral" as const);
};

const serverSubText = (state: string, serverBalance: number) => {
  if (state === "CHECKING") return "Server DID commit +$5.00";

  if (serverBalance > 0) return "Persisted on bank ledger";

  return "No deposits committed yet";
};

function AttemptLogList({
  entries,
  lane,
}: {
  readonly entries: ReadonlyArray<AttemptEntry>;
  readonly lane: Lane;
}) {
  return (
    <div className="fs-machine-log" style={{ marginTop: "0.85rem" }}>
      {entries.length === 0 ? (
        <span>
          Click <code>Rapid ×3</code> or <code>Send(&#123; cents: 500 &#125;)</code> before clicking
          a server response to see how <code>{lane}</code> behaves.
        </span>
      ) : (
        entries.map((entry) => (
          <div
            key={entry.id}
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "0.45rem",
              alignItems: "center",
              marginBottom: "0.25rem",
            }}
          >
            <span>attempt #{entry.id}</span>
            <span className="fs-badge" data-tone={attemptTone(entry.status)}>
              {attemptLabel(entry.status)}
            </span>
            <span style={{ color: "var(--fs-ink-muted)" }}>{entry.detail}</span>
          </div>
        ))
      )}
    </div>
  );
}

type DepositWired = ReturnType<typeof createDepositApp>;

function LiveConcurrencyDemo({
  lane,
  onSelectLane,
  controller,
  accountRef,
  sendEvent,
  resetEvent,
  tick,
  onReset,
}: {
  readonly lane: Lane;
  readonly onSelectLane: (lane: Lane) => void;
  readonly controller: ReturnType<typeof createConcurrencyController>;
  readonly accountRef: DepositWired["accountRef"];
  readonly sendEvent: DepositWired["Deposit"]["E"]["Send"];
  readonly resetEvent: DepositWired["Deposit"]["E"]["Reset"];
  readonly tick: number;
  readonly onReset: () => void;
}) {
  const actor = useActorByRef(accountRef, {});

  const snap = useView(actor, (snapshot) => ({
    state: snapshot.state,
    memory: snapshot.memory,
    row: [...snapshot.operations.deposit.values()][0],
  }));

  const rapidTimersRef = useRef<Array<number>>([]);

  useEffect(
    () => () => {
      for (const timer of rapidTimersRef.current) window.clearTimeout(timer);
    },
    [],
  );

  void tick;
  const entries = controller.entries;
  const inFlight = controller.inFlight;
  const serverBalance = controller.serverBalance;
  const hasNotSent = snap.memory.busyCount > 0;

  const sendDeposit = () => {
    const live = actor.getSnapshot();

    if (Option.isSome(live) && live.value.state === "CHECKING") return;

    if (controller.entries.some((entry) => entry.status === "unknown")) return;

    const tag = controller.nextTag();
    controller.noteIntent(tag, 500);
    actor.send(sendEvent({ tag, cents: 500 }));
  };

  const clearRapidTimers = () => {
    for (const timer of rapidTimersRef.current) window.clearTimeout(timer);
    rapidTimersRef.current = [];
  };

  const rapidClickThree = () => {
    const live = actor.getSnapshot();

    if (Option.isSome(live) && live.value.state === "CHECKING") return;

    if (controller.entries.some((entry) => entry.status === "unknown")) return;

    clearRapidTimers();
    sendDeposit();
    rapidTimersRef.current.push(
      window.setTimeout(sendDeposit, 35),
      window.setTimeout(sendDeposit, 70),
    );
  };

  const resetAll = () => {
    clearRapidTimers();
    actor.send(resetEvent());
    controller.resetLog();
    onReset();
  };

  return (
    <DiagramCard
      status={cardStatusFor(snap.state, inFlight !== undefined, hasNotSent)}
      title="Concurrency Lanes & Honest Endings · DepositMachine"
      summary={LANE_SUMMARY[lane]}
      headerRight={
        <button
          type="button"
          className="fs-btn"
          disabled={entries.length === 0 && snap.state === "READY"}
          onClick={resetAll}
        >
          Reset
        </button>
      }
      controls={
        <>
          <ModeSegmented
            label="Lane"
            value={lane}
            options={[
              { value: "reject", label: "reject" },
              { value: "serialize", label: "serialize" },
              { value: "cancel", label: "cancel" },
              { value: "latest", label: "latest" },
            ]}
            onChange={onSelectLane}
          />
          <div className="fs-kcard-row">
            <span className="fs-control-label">Send:</span>
            <EventButton
              label="Send({ cents: 500 })"
              disabled={snap.state === "CHECKING"}
              onClick={sendDeposit}
            />
            <button
              type="button"
              className="fs-btn"
              disabled={snap.state === "CHECKING"}
              onClick={rapidClickThree}
            >
              Rapid ×3
            </button>
          </div>
          <div className="fs-kcard-row">
            <span className="fs-control-label">Server response:</span>
            <button
              type="button"
              className="fs-btn"
              data-variant="primary"
              disabled={inFlight === undefined}
              onClick={() => inFlight?.resolve("ok")}
            >
              ✓ 200 OK (#{inFlight?.id ?? "–"})
            </button>
            <button
              type="button"
              className="fs-btn"
              disabled={inFlight === undefined}
              onClick={() => inFlight?.resolve("decline")}
            >
              ✕ 422 Declined
            </button>
            <button
              type="button"
              className="fs-btn"
              disabled={inFlight === undefined}
              onClick={() => inFlight?.resolve("drop")}
            >
              ⚠ Drop ACK (unknown)
            </button>
          </div>
        </>
      }
      code={
        <CodeStrip
          title={`transaction({ concurrency: "${lane}" }) + DepositMachine`}
          lines={buildConcurrencyCodeLines(lane)}
          activeIds={activeCodeLines(lane, snap.state, entries)}
        />
      }
      caption={
        <>
          <b>Try it:</b> click <code>Rapid ×3</code> (or tap <code>Send</code> multiple times before
          answering the server) under all four lanes, then test <code>422 Declined</code> and{" "}
          <code>Drop ACK (unknown)</code> to watch <code>DepositMachine</code> stay honest in{" "}
          <code>CHECKING</code> while server truth reaches <code>$5.00</code>.
        </>
      }
    >
      <div className="fs-tile-grid">
        <StateTile
          kicker="DepositMachine.state"
          value={snap.state}
          tone={clientTileTone(snap.state)}
          sub={clientTileSub(snap.state, snap.memory.confirmedCents, lane)}
          reason={depositStatusReason(snap.state, snap.memory.declinedCode)}
          reasonTone={snap.state === "REFUSED" ? "err" : "warn"}
        />

        <StateTile
          kicker={`operations.deposit (${lane})`}
          value={inFlight !== undefined ? `in-flight #${inFlight.id}` : "idle"}
          tone={opsTileTone(inFlight !== undefined, hasNotSent)}
          sub={laneSummaryText(Option.fromUndefinedOr(snap.row), snap.memory.busyCount)}
          reason={hasNotSent ? `notSent ×${snap.memory.busyCount} off-wire` : undefined}
          reasonTone="warn"
        />

        <StateTile
          kicker="BankApi.truth (server)"
          value={`$${(serverBalance / 100).toFixed(2)}`}
          tone={serverBalance > 0 ? "ok" : "neutral"}
          sub={serverSubText(snap.state, serverBalance)}
          reason={snap.state === "CHECKING" ? "ACK lost mid-wire" : undefined}
          reasonTone="warn"
        />
      </div>

      <AttemptLogList entries={entries} lane={lane} />
    </DiagramCard>
  );
}

function LiveConcurrencyHost() {
  const [lane, setLane] = useState<Lane>("reject");
  const [runVersion, setRunVersion] = useState(0);
  const [tick, setTick] = useState(0);

  const controller = useMemo(
    () => createConcurrencyController(lane, runVersion, () => setTick((n) => n + 1)),
    [lane, runVersion],
  );

  return (
    <FlowProvider key={`${lane}-${runVersion}`} setup={controller.wired.setup}>
      <LiveConcurrencyDemo
        lane={lane}
        onSelectLane={(nextLane) => {
          setLane(nextLane);
          setRunVersion((v) => v + 1);
        }}
        controller={controller}
        accountRef={controller.wired.accountRef}
        sendEvent={controller.wired.Deposit.E.Send}
        resetEvent={controller.wired.Deposit.E.Reset}
        tick={tick}
        onReset={() => setRunVersion((v) => v + 1)}
      />
    </FlowProvider>
  );
}

export function ConcurrencyDemo() {
  const hydrated = useHydrated();

  if (!hydrated) {
    return (
      <DiagramCard
        status="idle"
        title="Concurrency Lanes & Honest Endings · DepositMachine"
        summary={LANE_SUMMARY.reject}
        headerRight={
          <button type="button" className="fs-btn" disabled>
            Reset
          </button>
        }
        controls={
          <>
            <ModeSegmented
              label="Lane"
              value="reject"
              options={[
                { value: "reject", label: "reject" },
                { value: "serialize", label: "serialize" },
                { value: "cancel", label: "cancel" },
                { value: "latest", label: "latest" },
              ]}
              onChange={() => {}}
            />
            <div className="fs-kcard-row">
              <span className="fs-control-label">Send:</span>
              <EventButton label="Send({ cents: 500 })" disabled onClick={() => {}} />
              <button type="button" className="fs-btn" disabled>
                Rapid ×3
              </button>
            </div>
            <div className="fs-kcard-row">
              <span className="fs-control-label">Server response:</span>
              <button type="button" className="fs-btn" data-variant="primary" disabled>
                ✓ 200 OK (–)
              </button>
              <button type="button" className="fs-btn" disabled>
                ✕ 422 Declined
              </button>
              <button type="button" className="fs-btn" disabled>
                ⚠ Drop ACK (unknown)
              </button>
            </div>
          </>
        }
        code={
          <CodeStrip
            title='transaction({ concurrency: "reject" }) + DepositMachine'
            lines={buildConcurrencyCodeLines("reject")}
            activeIds={["concurrency"]}
          />
        }
        caption={
          <>
            <b>Try it:</b> click <code>Rapid ×3</code> (or tap <code>Send</code> multiple times
            before answering the server) under all four lanes, then test <code>422 Declined</code>{" "}
            and <code>Drop ACK (unknown)</code> to watch <code>DepositMachine</code> stay honest in{" "}
            <code>CHECKING</code> while server truth reaches <code>$5.00</code>.
          </>
        }
      >
        <div className="fs-tile-grid">
          <StateTile kicker="DepositMachine.state" value="READY" sub='lane: "reject"' />
          <StateTile kicker="operations.deposit (reject)" value="idle" sub="pending: false" />
          <StateTile
            kicker="BankApi.truth (server)"
            value="$0.00"
            sub="No deposits committed yet"
          />
        </div>
        <div className="fs-machine-log">
          Waiting for intents · click Rapid ×3 or Send({"{"} cents: 500 {"}"})
        </div>
      </DiagramCard>
    );
  }

  return <LiveConcurrencyHost />;
}
