"use client";

import { codeColumn, regionLine } from "./card-code";
import { CardKit, type KitRow, type RowResult } from "./card-kit";
import {
  BANK_STATE,
  BEFORE_STATE,
  DISARMED,
  factKey,
  HOP_MS,
  type Note,
  recordingOf,
} from "./card-recording";
import recorded from "../../generated/cards/schedules.json";

const recording = recordingOf(recorded);

const DONE = "bank/parts/deposit.ts";

const COLUMNS = [
  codeColumn("Before: onSuccess", [
    {
      id: "react-timer",
      code: regionLine("cards/parts/before-timer.tsx", "before-timer", "setTimeout("),
      tone: "err",
    },
  ]),
  codeColumn("Flow", [
    { id: "exit", code: regionLine(DONE, "done-state", "DONE:"), tone: "warn" },
    { id: "arm", code: regionLine(DONE, "done-state", "schedules:"), tone: "ok" },
  ]),
];

const ROWS: ReadonlyArray<KitRow> = [
  { id: "deposit", label: "Deposit", hint: "$5" },
  { id: "react", label: "setTimeout", hint: "in onSuccess" },
  { id: "flow", label: "schedules", hint: "on DONE" },
];

const TONES = new Map<string, RowResult["tone"]>([
  [BEFORE_STATE.fired, "err"],
  [DISARMED, "warn"],
  [BANK_STATE.DONE, "ok"],
]);

const result = (row: string, facts: ReadonlyMap<string, string>) => {
  const state = facts.get(factKey(row, "state"));

  return { text: state ?? "", tone: TONES.get(state ?? "") };
};

const say = ({ key }: Note) => {
  if (key === "done")
    return "The deposit landed: DONE armed autoReset, and the setTimeout started too. Both count to 5 s.";

  if (key === "left")
    return "User left: Reset exited DONE, so Flow disarmed its timer. The setTimeout was never cleared.";

  if (key === "fired") return "The setTimeout fired after the user left. Flow's timer never did.";

  return "Deposit sent. Both timers wait for the deposit to land.";
};

export function SchedulesCard() {
  return (
    <CardKit
      label="A setTimeout outlives its screen while a schedule on DONE is disarmed on exit"
      question="The user leaves after depositing. Does the timer still fire?"
      action="Deposit, then leave"
      idle="One click deposits $5, then has the user leave 2 s into the 5 s timer."
      recording={recording}
      rows={ROWS}
      say={say}
      result={result}
      columns={COLUMNS}
      hopMs={HOP_MS["schedules"]}
      resultWidth="8.4rem"
    />
  );
}
