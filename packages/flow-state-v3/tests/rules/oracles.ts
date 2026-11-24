import { Predicate } from "effect";
import type { EvidenceOf } from "../../src/host/inspect.ts";
import type { Oracle } from "./instances.ts";

// What each fixture's declarations want, written from the Changes wanted table and each slot's
// declaration (its node, `.each` list, `by`, `max`, `.resumable()`), never from the runtime.

type Memory = EvidenceOf<"Published">["memory"];

const NONE: Memory = {};

// FLOW_STATE_ALLOW_UNKNOWN: a shown entry's fields, each read by the oracle that names it.
type Entry = { readonly [field: string]: unknown };

// A shown list's entries, each a record; nothing for any other value. Read plainly, not by a
// Schema: the oracles run on every published record of every reload variant.
// FLOW_STATE_ALLOW_UNKNOWN: a published memory field, read by its shape.
const list = (value: unknown) => (Array.isArray(value) ? value.filter(Predicate.isObject) : []);

// A shown record; empty for any other value.
// FLOW_STATE_ALLOW_UNKNOWN: a published memory field, read by its shape.
const recordOf = (value: unknown) =>
  Predicate.isObject(value) && !Array.isArray(value) ? value : NONE;

// The repaired list: keys by `by`, a repeated key at its first position, keys past `max` dropped.
const repaired = (entries: ReadonlyArray<string>, max: number) =>
  [...new Set(entries)].slice(0, max);

// FLOW_STATE_ALLOW_UNKNOWN: a published memory field, read by its shape.
const keysBy = (value: unknown, by: string, max: number) =>
  repaired(
    list(value).map((e) => String(e[by])),
    max,
  );

const slice = (memory: Memory, name: string) => recordOf(memory[name]);

// A slot's shown copies by key.
const copiesIn = (memory: Entry, name: string) =>
  new Map(list(memory[name]).map((c) => [String(c["key"]), c] as const));

const copiesOf = (memory: Entry, name: string, key: string) =>
  copiesIn(memory, name).get(key) ?? NONE;

const none = () => 0;

const at = (live: boolean, addresses: ReadonlyArray<string>) =>
  live ? { live: addresses, frozen: [] } : { live: [], frozen: addresses };

// A board's column copies under the slot `name`, each with its cards' copies and theirs.
const columnsOf = (memory: Memory, name: string) => {
  const columns = copiesIn(memory, name);

  return keysBy(memory["columns"], "id", 20).flatMap((c) => {
    const column = columns.get(c) ?? NONE;
    const cards = copiesIn(column, "stack");

    return [
      `${name}[${c}]`,
      ...keysBy(column["cards"], "id", 500).flatMap((k) => [
        `${name}[${c}]/stack[${k}]`,
        ...keysBy((cards.get(k) ?? NONE)["items"], "id", 50).map(
          (i) => `${name}[${c}]/stack[${k}]/checklist[${i}]`,
        ),
      ]),
    ];
  });
};

// The quote's subroutine states, each live while the quote's state is at or below it, with the
// claims screen's stepper.
const QUOTE_STEPS = [
  ["DETAILS.MAIN_DRIVER", "MAIN_DRIVER"],
  ["DETAILS.MAIN_DRIVER.CLAIMS", "MAIN_DRIVER/stepper"],
  ["CAR", "CAR"],
  ["EXTRAS.NAMED.SECOND_DRIVER", "SECOND_DRIVER"],
  ["EXTRAS.NAMED.SECOND_DRIVER.CLAIMS", "SECOND_DRIVER/stepper"],
] as const;

// The cover's add-ons, each with its note, placed on COVER alone, not resumable.
const addonsOf = (state: string, memory: Memory) =>
  state === "EXTRAS.NAMED.COVER"
    ? keysBy(memory["picked"], "id", 5).flatMap((k) => [`addons[${k}]`, `addons[${k}]/note`])
    : [];

// The board's filter bar: placed on BOARD alone, not resumable.
const barOf = (board: boolean) => ["filter"].filter(() => board);

/**
 * The fixtures' oracles, by machine id.
 */
export const oracles = {
  "Home/Room": {
    wanted: (state, memory) =>
      at(
        state.startsWith("ONLINE"),
        keysBy(memory["sensors"], "id", 32).map((k) => `probes[${k}]`),
      ),
    callbacks: none,
  },
  "Chat/Thread": {
    wanted: (_state, memory) => ({
      live: [
        "composer",
        ...keysBy(slice(memory, "composer")["attachments"], "ref", 10).map(
          (k) => `composer/uploads[${k}]`,
        ),
      ],
      frozen: [],
    }),
    callbacks: (address) => (address === "composer" ? 1 : 0),
  },
  "Shop/CheckoutFlow": {
    wanted: (state) => ({
      live: ["card", "form", "CHALLENGE"].filter(
        (slot) =>
          slot === "card" ||
          (slot === "form" && state === "ADDRESS") ||
          (slot === "CHALLENGE" && state.startsWith("CHALLENGE")),
      ),
      frozen: [],
    }),
    callbacks: (address) => (address === "form" || address === "CHALLENGE" ? 1 : 0),
  },
  "Shop/Cart": {
    wanted: (_state, memory) => ({
      live: repaired(Object.keys(recordOf(memory["lines"])), 200).map((k) => `cartLines[${k}]`),
      frozen: [],
    }),
    callbacks: none,
  },
  "Wizard/Quote": {
    wanted: (state, memory) => ({
      live: [
        ...QUOTE_STEPS.filter(([prefix]) => state.startsWith(prefix)).map(([, slot]) => slot),
        ...addonsOf(state, memory),
      ],
      frozen: [],
    }),
    callbacks: (address) => (address === "MAIN_DRIVER" || address.startsWith("addons[") ? 1 : 0),
  },
  "Kanban/Board": {
    wanted: (state, memory) => {
      const board = state === "BOARD";
      const own = at(board, columnsOf(memory, "lanes"));

      return { live: ["presence", ...barOf(board), ...own.live], frozen: own.frozen };
    },
    callbacks: none,
  },
  "Draft/Document": {
    wanted: (state, memory) =>
      at(
        state === "EDITING",
        keysBy(memory["sections"], "id", 50).flatMap((s) => [
          `parts[${s}]`,
          ...[`parts[${s}]/picture`].filter(() =>
            Predicate.isObject(copiesOf(memory, "parts", s)["picked"]),
          ),
        ]),
      ),
    callbacks: none,
  },
  "Bank/TransferForm": {
    wanted: (state) => ({ live: state.startsWith("STEP_UP") ? ["STEP_UP"] : [], frozen: [] }),
    callbacks: none,
  },
  "Auth/Session": {
    wanted: (state) => ({ live: state.startsWith("REAUTH") ? ["REAUTH"] : [], frozen: [] }),
    callbacks: (address) => (address === "REAUTH" ? 1 : 0),
  },
  "Git/Repo": { wanted: () => ({ live: ["limit"], frozen: [] }), callbacks: none },
  "Search/SearchPage": { wanted: () => ({ live: ["filters"], frozen: [] }), callbacks: none },
} satisfies Readonly<Record<string, Oracle>>;

/**
 * The oracles of the kanban board's later release: `columnViews` and `filter` on BOARD, `banner` on
 * the root, no `presence`.
 */
export const editedOracles = {
  "Kanban/Board": {
    wanted: (state, memory) => {
      const board = state === "BOARD";
      const own = at(board, columnsOf(memory, "columnViews"));

      return { live: ["banner", ...barOf(board), ...own.live], frozen: own.frozen };
    },
    callbacks: none,
  },
} satisfies Readonly<Record<string, Oracle>>;

/**
 * The oracle of the chat thread's release with no composer: no instance at all.
 */
export const droppedOracles = {
  "Chat/Thread": { wanted: () => ({ live: [], frozen: [] }), callbacks: none },
} satisfies Readonly<Record<string, Oracle>>;
