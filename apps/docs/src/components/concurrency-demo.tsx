"use client";

import { useId, useState } from "react";
import { DiagramBox, DiagramLegend, SignalEdge, SvgMarkers } from "./diagram-kit";

type Lane = "reject" | "serialize" | "cancel";

type DemoState = "READY" | "SENDING" | "DONE" | "CHECKING";

type Entry = {
  readonly id: number;
  readonly status: "in-flight" | "queued" | "done" | "notSent" | "cancelled" | "unknown";
};

const entryTone = (status: Entry["status"]) => {
  if (status === "done") return "ok" as const;

  if (status === "in-flight") return "mark" as const;

  if (status === "cancelled") return "err" as const;

  return "warn" as const;
};

const gateSubtitle = (queuedCount: number, rejectedId: number) => {
  if (queuedCount > 0) return `FIFO queue: ${queuedCount} waiting`;

  if (rejectedId > 0) return `blocked #${rejectedId} → notSent`;

  return "ready for write";
};

const boxTone = (
  primary: boolean,
  secondary: boolean,
  primaryTone: "warn" | "mark",
  secondaryTone: "mark" | "warn",
) => {
  if (primary) return primaryTone;

  if (secondary) return secondaryTone;

  return "neutral" as const;
};

const applySend = (entries: ReadonlyArray<Entry>, lane: Lane, id: number) => {
  const hasInFlight = entries.some((entry) => entry.status === "in-flight");

  if (!hasInFlight) return [...entries, { id, status: "in-flight" as const }];

  if (lane === "reject") return [...entries, { id, status: "notSent" as const }];

  if (lane === "serialize") return [...entries, { id, status: "queued" as const }];

  return [
    ...entries.map((entry) =>
      entry.status === "in-flight" ? { ...entry, status: "cancelled" as const } : entry,
    ),
    { id, status: "in-flight" as const },
  ];
};

const nextStateOf = (dropResponse: boolean, hasQueued: boolean) => {
  if (dropResponse) return "CHECKING" as const;

  if (hasQueued) return "SENDING" as const;

  return "DONE" as const;
};

const applyResolve = (entries: ReadonlyArray<Entry>, dropResponse: boolean) => {
  const current = entries.find((entry) => entry.status === "in-flight");
  const outcome = dropResponse ? ("unknown" as const) : ("done" as const);
  const nextQueued = dropResponse ? undefined : entries.find((entry) => entry.status === "queued");

  const updated = entries.map((entry) => {
    if (current && entry.id === current.id) return { ...entry, status: outcome };

    if (nextQueued && entry.id === nextQueued.id) return { ...entry, status: "in-flight" as const };

    return entry;
  });

  return { updated, nextState: nextStateOf(dropResponse, Boolean(nextQueued)) };
};

export function ConcurrencyDemo() {
  const uid = useId().replaceAll(":", "");
  const [lane, setLane] = useState<Lane>("reject");
  const [dropResponse, setDropResponse] = useState(false);
  const [state, setState] = useState<DemoState>("READY");
  const [serverBalance, setServerBalance] = useState(0);
  const [entries, setEntries] = useState<ReadonlyArray<Entry>>([]);
  const [nextId, setNextId] = useState(1);

  const reset = (nextLane = lane) => {
    setLane(nextLane);
    setState("READY");
    setServerBalance(0);
    setEntries([]);
    setNextId(1);
  };

  const sendClick = () => {
    const id = nextId;
    setNextId(id + 1);
    setState("SENDING");
    setEntries((current) => applySend(current, lane, id));
  };

  const resolveInFlight = () => {
    if (!entries.some((entry) => entry.status === "in-flight")) return;
    setServerBalance((balance) => balance + 5);
    const { updated, nextState } = applyResolve(entries, dropResponse);
    setEntries(updated);
    setState(nextState);
  };

  const inFlight = entries.find((entry) => entry.status === "in-flight");
  const queuedCount = entries.filter((entry) => entry.status === "queued").length;
  const lastEntry = entries.length > 0 ? entries[entries.length - 1] : undefined;
  const rejectedId = lastEntry && lastEntry.status === "notSent" ? lastEntry.id : 0;
  const isDropped = state === "CHECKING";

  return (
    <figure className="fs-figure">
      <div className="fs-demo-head">
        <span className="fs-demo-title">Concurrency Lanes & Honest Endings</span>
        <div className="fs-demo-row">
          {(["reject", "serialize", "cancel"] as const).map((option) => (
            <button
              key={option}
              type="button"
              className="fs-btn"
              data-active={lane === option}
              onClick={() => reset(option)}
            >
              {option}
            </button>
          ))}
        </div>
      </div>

      <DiagramLegend />

      <svg
        viewBox="0 0 660 148"
        width="100%"
        role="img"
        aria-label="Animated client, concurrency lane gate, and server truth sequence diagram"
      >
        <SvgMarkers uid={uid} />

        <DiagramBox
          x={12}
          y={16}
          width={176}
          height={96}
          kicker="Client Machine"
          title={state}
          subtitle={isDropped ? "Outcome.unknown → CHECKING" : `lane: "${lane}"`}
          tone={boxTone(isDropped, Boolean(inFlight), "warn", "mark")}
        />

        <DiagramBox
          x={244}
          y={22}
          width={172}
          height={84}
          kicker={`Lane Gate (${lane})`}
          title={inFlight ? `in-flight #${inFlight.id}` : "idle"}
          subtitle={gateSubtitle(queuedCount, rejectedId)}
          tone={boxTone(Boolean(inFlight), rejectedId > 0, "mark", "warn")}
          dashed={!inFlight}
        />

        <DiagramBox
          x={472}
          y={16}
          width={176}
          height={96}
          kicker="Server Truth"
          title={`$${serverBalance}.00`}
          subtitle={isDropped ? "Server DID commit!" : "BankServer.truth"}
          tone={serverBalance > 0 ? "ok" : "neutral"}
        />

        <SignalEdge
          uid={uid}
          d="M 188 54 L 242 54"
          active={Boolean(inFlight)}
          pulse={Boolean(inFlight)}
        />
        <SignalEdge
          uid={uid}
          d="M 416 54 L 470 54"
          active={Boolean(inFlight)}
          pulse={Boolean(inFlight)}
        />

        {isDropped ? (
          <g>
            <path
              d="M 560 112 L 560 126 L 350 126"
              fill="none"
              stroke="var(--fs-warn)"
              strokeWidth="1.75"
              strokeDasharray="4 3"
            />
            <text
              x="330"
              y="142"
              textAnchor="middle"
              style={{
                fontFamily: "var(--fs-mono)",
                fontSize: "11px",
                fontWeight: 700,
                fill: "var(--fs-warn)",
              }}
            >
              ✕ response dropped mid-wire → client stays honest in CHECKING
            </text>
          </g>
        ) : (
          <path
            d="M 560 112 L 560 126 L 100 126 L 100 112"
            fill="none"
            stroke="var(--fs-rule)"
            strokeWidth="1.2"
          />
        )}
      </svg>

      <div className="fs-machine-events">
        <span className="fs-control-label">Send event:</span>
        <button type="button" className="fs-btn" data-variant="event" onClick={sendClick}>
          ⚡ Send(&#123; cents: 500 &#125;) #{nextId}
        </button>
        <button type="button" className="fs-btn" disabled={!inFlight} onClick={resolveInFlight}>
          {dropResponse ? "Simulate dropped response" : "Simulate 200 OK"}
        </button>
        <button
          type="button"
          className="fs-btn"
          data-active={dropResponse}
          onClick={() => setDropResponse((current) => !current)}
        >
          Fault: {dropResponse ? "Drop response ON" : "Drop response OFF"}
        </button>
        <button
          type="button"
          className="fs-btn"
          disabled={entries.length === 0}
          onClick={() => reset()}
        >
          Reset
        </button>
      </div>

      <div className="fs-machine-log">
        {entries.length === 0 ? (
          <span>
            Click &quot;Send deposit&quot; twice before clicking &quot;Server responds&quot; to test
            this lane.
          </span>
        ) : (
          entries.map((entry) => (
            <div
              key={entry.id}
              style={{
                display: "flex",
                gap: "0.5rem",
                alignItems: "center",
                marginBottom: "0.2rem",
              }}
            >
              <span>write #{entry.id}</span>
              <span className="fs-badge" data-tone={entryTone(entry.status)}>
                {entry.status}
              </span>
              {entry.status === "notSent" && <span>skipped by reject lane — never hit server</span>}
              {entry.status === "unknown" && (
                <span>server committed $5, client honestly entered CHECKING</span>
              )}
            </div>
          ))
        )}
      </div>

      <figcaption>
        <b>Try it:</b> send two deposits in a row under <code>reject</code>, <code>serialize</code>,
        and <code>cancel</code>, then toggle <code>Drop response ON</code> to see the client stay
        honest in <code>CHECKING</code> while server truth moves to <code>$5.00</code>.
      </figcaption>
    </figure>
  );
}
