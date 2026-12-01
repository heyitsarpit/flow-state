import { escaped } from "../../render.ts";
import type { Cut } from "../testing/run.ts";
import type { Trace } from "../trace-record.ts";
import { cliRedactedCut, cliRedactorOf } from "../trace-redact.ts";
import { counted, footer, type Paint, railList, sectionHeader, widthOf } from "../text-layout.ts";
import { actorDisplayName } from "../trace-filters.ts";

// `trace --at`'s cut: the sections a checkpoint's cut prints, after the run up to it.

// Rows of two columns for a rail list, the first padded to its widest entry so the second lines
// up under the rail's last mark, which is one column wider than the others.
const columns = (rows: ReadonlyArray<readonly [string, string]>) => {
  const width = Math.max(0, ...rows.map(([left]) => widthOf(left)));

  return rows.map(
    ([left, right], n) =>
      `${left}${" ".repeat(width - widthOf(left) + (n === rows.length - 1 ? 2 : 3))}${right}`,
  );
};

// A count of each item, its name alone when it is one: `4 flush, acknowledge`.
const tally = (items: ReadonlyArray<string>) =>
  [...new Set(items)]
    .map((item) => {
      const count = items.filter((i) => i === item).length;

      return count === 1 ? item : `${String(count)} ${item}`;
    })
    .join(", ");

const openText = (tab: { readonly name: string; readonly open: number }) =>
  `${escaped(tab.name)}:${String(tab.open)}`;

// The tabs, loads, batches, edge, stored records and images a cut holds, one row each.
const storeRows = (cut: Cut) => {
  const { loads, batches, stored, images } = cut.records;
  const byStatus = (status: string) => batches.filter((b) => b.status === status).length;
  const opens = [...new Set(batches.map((b) => openText(b.tab)))];

  const actorsStored = [...stored.keys()].flatMap((key) =>
    key.startsWith("actor/") ? [actorDisplayName(key.slice("actor/".length), false)] : [],
  );

  const others = stored.size - actorsStored.length;
  const othersText = others === 0 ? [] : [counted(others, "other record")];
  const storedText = stored.size === 0 ? "none" : [...actorsStored, ...othersText].join(", ");

  const openRows = opens.map((open) => {
    const own = batches.filter((b) => openText(b.tab) === open);

    const row: readonly [string, string] = [
      "",
      `${open} ${String(own.length)} (${tally(own.map((b) => b.purpose))})`,
    ];

    return row;
  });

  const rows: ReadonlyArray<readonly [string, string]> = [
    [
      "tabs",
      Object.entries(cut.tabs)
        .map(
          ([name, tab]) => `${escaped(name)}: ${tab.life.toLowerCase()}, open ${String(tab.open)}`,
        )
        .join(" · "),
    ],
    [
      "loads",
      loads.length === 0
        ? "none"
        : loads
            .map(
              (l) =>
                `${openText(l.tab)} at ${l.step < 0 ? "boot" : `step ${String(l.step)}`} ${l.status}`,
            )
            .join(" · "),
    ],
    [
      "batches",
      `${byStatus("landed")} landed · ${byStatus("held")} held · ${byStatus("aborted")} aborted · ${byStatus("refused")} refused`,
    ],
    ...openRows,
    [
      "edge",
      `marked ${cut.edge.marked.size} · waiting ${cut.edge.waiting.size} · flying ${cut.edge.flying.size} · landed ${cut.edge.landed.size}`,
    ],
    ["stored", storedText],
    ["images", images.length === 0 ? "none noted" : `${counted(images.length, "image")} noted`],
  ];

  return columns(rows);
};

/**
 * The cut a checkpoint holds, as `trace --at` prints it after the run up to it: each actor with
 * its state, who holds each, the work in flight, the tabs and store, and the calls.
 */
export const cutText = (id: string, name: string, step: number, cut: Cut, paint: Paint) => {
  const { actors, lanes, owed, timers, uses, lazyEntries, lifecycle } = cut.inspection;
  const named = (key: string) => actorDisplayName(key, false);

  const actorRows = columns(actors.map((a) => [named(a.actor), escaped(a.snapshot.state)]));
  const heldRows = columns(uses.map((u) => [named(u.actor), u.uses.join(", ")]));

  const calls = columns(
    cut.calls.map((c) => [`${escaped(c.server)}.${escaped(c.endpoint)}`, c.status]),
  );

  return [
    sectionHeader(
      `cut ${escaped(name)}`,
      `step ${String(step)} · @${cut.now}ms · runtime ${lifecycle}`,
      paint,
    ),
    "",
    paint.bold("actors"),
    ...railList(actorRows.length === 0 ? ["none"] : actorRows, paint),
    "",
    paint.bold("held by (uses)"),
    ...railList(heldRows.length === 0 ? ["none"] : heldRows, paint),
    "",
    paint.bold("work"),
    ...railList(
      columns([
        ["lanes", lanes.length === 0 ? "none in flight or held" : counted(lanes.length, "lane")],
        ["owed endings", owed.length === 0 ? "none" : counted(owed.length, "owed ending")],
        ["timers", timers.length === 0 ? "none armed" : counted(timers.length, "timer")],
        [
          "lazy entries",
          lazyEntries.length === 0
            ? "none"
            : counted(lazyEntries.length, "lazy entry", "lazy entries"),
        ],
      ]),
      paint,
    ),
    "",
    paint.bold("tabs and store"),
    ...railList(storeRows(cut), paint),
    "",
    paint.bold("calls"),
    ...railList(calls.length === 0 ? ["none"] : calls, paint),
    "",
    ...footer(
      "ok",
      `${escaped(id)} · cut ${escaped(name)} · ${counted(actors.length, "actor")}, ${counted(lanes.length, "lane")}, ${counted(owed.length, "owed ending")}, ${counted(timers.length, "timer")}`,
      paint,
    ),
  ].join("\n");
};

/**
 * A checkpoint's cut as `trace --at` prints it: its sensitive values digests as the trace's are,
 * the store's keys among them.
 */
// RETURN_TYPE: the Cut contract; the redactor's copy would name the app's definitions' types.
export const shownCut = (run: Trace, cut: Cut): Cut => {
  const redactor = cliRedactorOf(run);

  return redactor.value({
    ...cut,
    inspection: cliRedactedCut(run, cut.inspection),
    records: { ...cut.records, stored: new Map(redactor.value([...cut.records.stored])) },
  });
};
