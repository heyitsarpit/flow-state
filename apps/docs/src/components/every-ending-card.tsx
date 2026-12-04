"use client";

import { codeColumn, regionLine } from "./card-code";
import { CardKit, type KitRow, type RowResult } from "./card-kit";
import { BANK_STATE, factKey, HOP_MS, type Note, recordingOf } from "./card-recording";
import recorded from "../../generated/cards/every-ending.json";

const recording = recordingOf(recorded);

const DEPOSIT = "bank/parts/deposit.ts";

const outcome = (startsWith: string) => regionLine(DEPOSIT, "deposit-outcomes", startsWith);

const COLUMNS = [
  codeColumn("deposit.outcomes", [
    { id: "success", code: outcome("success:"), tone: "ok" },
    { id: "declined", code: outcome("Declined:"), tone: "err" },
    { id: "unknown", code: outcome("unknown:"), tone: "warn" },
  ]),
  codeColumn("Send guard", [
    { id: "idle", code: regionLine(DEPOSIT, "send-handler", "O.deposit.idle"), tone: "warn" },
  ]),
];

const ROWS: ReadonlyArray<KitRow> = [
  { id: "ok", label: "Bank says OK", hint: "$5" },
  { id: "declined", label: "Over the limit", hint: "$600" },
  { id: "twice", label: "Clicked twice", hint: "$5" },
  { id: "lost", label: "Reply lost", hint: "$5" },
];

const TONES = new Map<string, RowResult["tone"]>([
  [BANK_STATE.DONE, "ok"],
  [BANK_STATE.REFUSED, "err"],
  [BANK_STATE.CHECKING, "warn"],
]);

const result = (row: string, facts: ReadonlyMap<string, string>) => {
  const state = facts.get(factKey(row, "state"));

  return {
    text: state ?? "",
    tone: TONES.get(state ?? ""),
    detail: facts.get(factKey(row, "bank")),
  };
};

const say = ({ key, args }: Note) => {
  if (key === "ok") return "The bank said OK: the first row is DONE.";

  if (key === "denied")
    return `Second click: denied (${args["reason"] ?? ""}); the row stays OPEN.`;

  if (key === "declined")
    return `The bank declined it, Declined("${args["code"] ?? ""}"): the row lands in REFUSED.`;

  if (key === "twiceDone")
    return "The first click finished and the row is DONE. The second never became a deposit.";

  if (key === "lost") return "Reply lost: the app can't tell whether the bank has it.";

  if (key === "all") return "Every answer lands in a named state; none is unhandled.";

  return "Four deposits go out 0.4 s apart, each to its own bank.";
};

export function EveryEndingCard() {
  return (
    <CardKit
      label="Four deposits, each ending a different way, each landing on a named state"
      question="The bank can answer four ways. Where does each one land?"
      action="Deposit"
      idle="Deposit sends four deposits, 0.4 s apart; each meets a different bank answer."
      recording={recording}
      rows={ROWS}
      say={say}
      result={result}
      columns={COLUMNS}
      hopMs={HOP_MS["every-ending"]}
    />
  );
}
