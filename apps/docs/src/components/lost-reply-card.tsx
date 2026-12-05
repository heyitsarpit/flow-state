"use client";

import { codeColumn, regionLine } from "./card-code";
import { CardKit, type KitRow, type RowResult } from "./card-kit";
import {
  BANK_STATE,
  BEFORE_STATE,
  factKey,
  HOP_MS,
  type Note,
  recordingOf,
} from "./card-recording";
import { StateBox } from "./diagram-kit";
import recorded from "../../generated/cards/lost-reply.json";

const recording = recordingOf(recorded);

const DEPOSIT = "bank/parts/deposit.ts";

const COLUMNS = [
  codeColumn("Before: useMutation", [
    {
      id: "on-error",
      code: regionLine("cards/parts/before-deposit.tsx", "before-deposit", "onError:"),
      tone: "warn",
    },
  ]),
  codeColumn("Flow", [
    { id: "unknown", code: regionLine(DEPOSIT, "deposit-outcomes", "unknown:"), tone: "warn" },
    {
      id: "checking",
      code: regionLine(DEPOSIT, "deposit-machine", "Unsure: {", 1),
      tone: "warn",
    },
    { id: "settle", code: regionLine(DEPOSIT, "checking-state", "target: S.DONE"), tone: "ok" },
  ]),
];

const ROWS: ReadonlyArray<KitRow> = [
  { id: "react", label: "useMutation", hint: "the Before" },
  { id: "flow", label: "Flow", hint: "deposit actor" },
];

const start = recording.facts.find((fact) => fact.row === "bank" && fact.at === 0)?.value ?? "";

const TONES = new Map<string, RowResult["tone"]>([
  [BANK_STATE.DONE, "ok"],
  [BANK_STATE.CHECKING, "warn"],
  [BEFORE_STATE.noAnswer, "warn"],
]);

const result = (row: string, facts: ReadonlyMap<string, string>) => {
  const state = facts.get(factKey(row, "state"));

  return { text: state ?? "", tone: TONES.get(state ?? "") };
};

const say = ({ key, args }: Note) => {
  if (key === "lost")
    return `The bank took the deposit (${args["after"] ?? ""}), but the reply was lost. React got no answer; Flow went to CHECKING.`;

  if (key === "settled")
    return "React could only say no answer. Flow re-read the balance and settled in DONE.";

  return `Deposit sent. The bank shows ${args["before"] ?? ""}.`;
};

export function LostReplyCard() {
  return (
    <CardKit
      label="A deposit lands but its reply is lost: the Before shows no answer, Flow checks and settles"
      question="The deposit lands, but the reply never comes back. What does the user see?"
      action="Deposit $5"
      idle="Deposit $5 sends one deposit whose reply is lost on the way back."
      recording={recording}
      rows={ROWS}
      say={say}
      result={result}
      columns={COLUMNS}
      hopMs={HOP_MS["lost-reply"]}
      resultWidth="6.6rem"
      figure={(facts) => (
        <StateBox
          name="BANK"
          active={facts.has(factKey("bank", "bank"))}
          tone="neutral"
          meta={facts.get(factKey("bank", "bank")) ?? start}
        />
      )}
    />
  );
}
