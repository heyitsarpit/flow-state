"use client";

import { useState } from "react";

type Lane = "reject" | "serialize" | "cancel";

type DemoState = "READY" | "SENDING" | "DONE" | "CHECKING";

type Entry = {
  readonly id: number;
  readonly status: "in-flight" | "queued" | "done" | "notSent" | "cancelled" | "unknown";
};

export function ConcurrencyDemo() {
  const [lane, setLane] = useState<Lane>("reject");
  const [dropResponse, setDropResponse] = useState(false);
  const [state, setState] = useState<DemoState>("READY");
  const [entries, setEntries] = useState<ReadonlyArray<Entry>>([]);
  const [nextId, setNextId] = useState(1);

  const switchLane = (next: Lane) => {
    setLane(next);
    setState("READY");
    setEntries([]);
    setNextId(1);
  };

  const sendClick = () => {
    const id = nextId;
    setNextId(id + 1);
    const hasInFlight = entries.some((entry) => entry.status === "in-flight");

    if (!hasInFlight) {
      setState("SENDING");
      setEntries([...entries, { id, status: "in-flight" }]);

      return;
    }

    if (lane === "reject") {
      setEntries([...entries, { id, status: "notSent" }]);

      return;
    }

    if (lane === "serialize") {
      setEntries([...entries, { id, status: "queued" }]);

      return;
    }

    setEntries([
      ...entries.map((entry) =>
        entry.status === "in-flight" ? { ...entry, status: "cancelled" as const } : entry,
      ),
      { id, status: "in-flight" },
    ]);
  };

  const resolveInFlight = () => {
    const current = entries.find((entry) => entry.status === "in-flight");

    if (!current) return;

    const outcome = dropResponse ? ("unknown" as const) : ("done" as const);
    const nextQueued = entries.find((entry) => entry.status === "queued");

    const updated = entries.map((entry) => {
      if (entry.id === current.id) return { ...entry, status: outcome };

      if (nextQueued && entry.id === nextQueued.id)
        return { ...entry, status: "in-flight" as const };

      return entry;
    });

    setEntries(updated);

    if (nextQueued) {
      setState("SENDING");
    } else if (dropResponse) {
      setState("CHECKING");
    } else {
      setState("DONE");
    }
  };

  const reset = () => {
    setState("READY");
    setEntries([]);
    setNextId(1);
  };

  const hasInFlight = entries.some((entry) => entry.status === "in-flight");

  return (
    <figure className="fs-figure">
      <div className="fs-machine-events" style={{ marginTop: 0 }}>
        {(["reject", "serialize", "cancel"] as const).map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => switchLane(option)}
            style={{
              fontWeight: lane === option ? 700 : 400,
              textDecoration: lane === option ? "underline" : "none",
              textUnderlineOffset: "0.25em",
            }}
          >
            concurrency: &quot;{option}&quot;
          </button>
        ))}
        <button
          type="button"
          onClick={() => setDropResponse((current) => !current)}
          style={{ marginLeft: "auto" }}
        >
          {dropResponse ? "[x] drop response" : "[ ] drop response"}
        </button>
      </div>

      <div className="fs-machine-events">
        <button type="button" onClick={sendClick}>
          Send write #{nextId}
        </button>
        <button type="button" disabled={!hasInFlight} onClick={resolveInFlight}>
          {dropResponse ? "Drop connection" : "Server responds 200"}
        </button>
        <button type="button" disabled={entries.length === 0} onClick={reset}>
          Reset
        </button>
      </div>

      <div className="fs-machine-log">
        <div>
          machine state: <strong>{state}</strong>
        </div>
        {entries.length === 0 ? (
          <div>Click &quot;Send write&quot; twice before clicking &quot;Server responds&quot;.</div>
        ) : (
          entries.map((entry) => (
            <div key={entry.id}>
              write #{entry.id} → <strong>{entry.status}</strong>
              {entry.status === "notSent" && " (delivered as notSent — never hit server)"}
              {entry.status === "unknown" && " (Outcome.unknown → Flow.uncertain → CHECKING)"}
            </div>
          ))
        )}
      </div>

      <figcaption>
        <b>Try it:</b> click <code>Send write</code> twice in a row under each lane, then toggle{" "}
        <code>drop response</code> to see why lost connections land in <code>CHECKING</code> instead
        of pretending the write failed.
      </figcaption>
    </figure>
  );
}
