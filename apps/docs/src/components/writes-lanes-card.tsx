"use client";

import { codeColumn, regionLine } from "./card-code";
import { CardKit, type KitRow, type RowResult } from "./card-kit";
import { factKey, HOP_MS, type Note, recordingOf } from "./card-recording";
import recorded from "../../generated/cards/writes-lanes.json";

const recording = recordingOf(recorded);

type Lane = {
  readonly id: string;
  readonly hint: string;
  readonly title: string;
  readonly file: string;
  readonly region: string;
  readonly landed: (count: number) => string;
};

const plural = (one: string) => (count: number) => `${count} ${one}${count === 1 ? "" : "s"}`;

const LANES: ReadonlyArray<Lane> = [
  {
    id: "reject",
    hint: "deposits",
    title: "deposit",
    file: "bank/parts/api.ts",
    region: "deposit-tx",
    landed: plural("deposit"),
  },
  {
    id: "latest",
    hint: "settings",
    title: "saveSettings",
    file: "cards/parts/lanes.ts",
    region: "lane-latest",
    landed: plural("save"),
  },
  {
    id: "serialize",
    hint: "transfers",
    title: "transfer",
    file: "cards/parts/lanes.ts",
    region: "lane-serialize",
    landed: plural("transfer"),
  },
  {
    id: "cancel",
    hint: "renames",
    title: "rename",
    file: "cards/parts/lanes.ts",
    region: "lane-cancel",
    landed: () => "last rename wins",
  },
];

const COLUMNS = LANES.map((lane) =>
  codeColumn(lane.title, [
    { id: lane.id, code: regionLine(lane.file, lane.region, "concurrency:"), tone: "mark" },
  ]),
);

const ROWS: ReadonlyArray<KitRow> = LANES.map(({ id, hint }) => ({ id, label: id, hint }));

const result = (row: string, facts: ReadonlyMap<string, string>) => {
  const count = Number(facts.get(factKey(row, "landed")));
  const lane = LANES.find((item) => item.id === row);
  const tone: RowResult["tone"] = "ok";

  return count > 0 ? { text: lane?.landed(count) ?? "", tone } : { text: "" };
};

const say = ({ key }: Note) => {
  if (key === "second")
    return "Second click: reject refused it and cancel cut the first call; latest and serialize queued it.";

  if (key === "third")
    return "Third click: latest replaced its queued click, reject refused again and cancel cut the second.";

  if (key === "landing")
    return "The first requests landed; latest and serialize started the next click in line.";

  if (key === "all")
    return "One deposit, two saves, three transfers, and the last rename wins. Earlier calls aborted; a real server may still have received them, so use cancel for writes where the last one wins.";

  return "First click: every lane accepted it and sent a request.";
};

export function WritesLanesCard() {
  return (
    <CardKit
      label="Four concurrency lanes compared on three fast clicks"
      question="You click Deposit three times on a slow connection. How many charges?"
      action="Click 3× fast"
      idle="Click 3× fast sends three clicks, 0.4 s apart, through all four lanes at once."
      recording={recording}
      rows={ROWS}
      say={say}
      result={result}
      columns={COLUMNS}
      hopMs={HOP_MS["writes-lanes"]}
      resultWidth="9.6rem"
    />
  );
}
