import type { Oracle } from "./instances.ts";

// What each fixture's declarations want, written from the Changes wanted table and each slot's
// declaration (its node, `.each` list, `by`, `max`, `.resumable()`), never from the runtime.

type Memory = Readonly<Record<string, unknown>>;

const list = (value: unknown): ReadonlyArray<Memory> =>
  Array.isArray(value) ? (value as ReadonlyArray<Memory>) : [];

// The repaired list: keys by `by`, a repeated key at its first position, keys past `max` dropped.
const repaired = (entries: ReadonlyArray<string>, max: number) =>
  entries.filter((k, n) => entries.indexOf(k) === n).slice(0, max);

const keysBy = (value: unknown, by: string, max: number) =>
  repaired(
    list(value).map((e) => String(e[by])),
    max,
  );

const slice = (memory: Memory, name: string): Memory => (memory[name] ?? {}) as Memory;

const copiesOf = (memory: Memory, name: string, key: string): Memory =>
  list(memory[name]).find((c) => c["key"] === key) ?? {};

const none = () => 0;

const at = (live: boolean, addresses: ReadonlyArray<string>) =>
  live ? { live: addresses, frozen: [] } : { live: [], frozen: addresses };

// A board's column copies under the slot `name`, each with its cards' copies and theirs.
const columnsOf = (memory: Memory, name: string) =>
  keysBy(memory["columns"], "id", 20).flatMap((c) => {
    const column = copiesOf(memory, name, c);

    return [
      `${name}[${c}]`,
      ...keysBy(column["cards"], "id", 500).flatMap((k) => [
        `${name}[${c}]/stack[${k}]`,
        ...keysBy(copiesOf(column, "stack", k)["items"], "id", 50).map(
          (i) => `${name}[${c}]/stack[${k}]/checklist[${i}]`,
        ),
      ]),
    ];
  });

/**
 * The fixtures' oracles, by machine id.
 */
export const oracles: Readonly<Record<string, Oracle>> = {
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
      live: [
        "card",
        ...(state === "ADDRESS" ? ["form"] : []),
        ...(state.startsWith("CHALLENGE") ? ["CHALLENGE"] : []),
      ],
      frozen: [],
    }),
    callbacks: (address) => (address === "form" || address === "CHALLENGE" ? 1 : 0),
  },
  "Shop/Cart": {
    wanted: (_state, memory) => ({
      live: repaired(Object.keys((memory["lines"] ?? {}) as Memory), 200).map(
        (k) => `cartLines[${k}]`,
      ),
      frozen: [],
    }),
    callbacks: none,
  },
  "Wizard/Quote": {
    wanted: (state) => ({
      live: state.startsWith("DETAILS.MAIN_DRIVER")
        ? ["MAIN_DRIVER"]
        : state.startsWith("CAR")
          ? ["CAR"]
          : state.startsWith("EXTRAS.NAMED.SECOND_DRIVER")
            ? ["SECOND_DRIVER"]
            : [],
      frozen: [],
    }),
    callbacks: (address) => (address === "MAIN_DRIVER" ? 1 : 0),
  },
  "Kanban/Board": {
    wanted: (state, memory) => {
      const board = state === "BOARD";
      const own = at(board, columnsOf(memory, "lanes"));

      return { live: ["presence", ...(board ? ["filter"] : []), ...own.live], frozen: own.frozen };
    },
    callbacks: none,
  },
  "Draft/Document": {
    wanted: (state, memory) =>
      at(
        state === "EDITING",
        keysBy(memory["sections"], "id", 50).flatMap((s) =>
          copiesOf(memory, "parts", s)["picked"] === null ||
          copiesOf(memory, "parts", s)["picked"] === undefined
            ? [`parts[${s}]`]
            : [`parts[${s}]`, `parts[${s}]/picture`],
        ),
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
};

/**
 * The oracles of the kanban board's later release: `columnViews` and `filter` on BOARD, `banner` on
 * the root, no `presence`.
 */
export const editedOracles: Readonly<Record<string, Oracle>> = {
  "Kanban/Board": {
    wanted: (state, memory) => {
      const board = state === "BOARD";
      const own = at(board, columnsOf(memory, "columnViews"));

      return { live: ["banner", ...(board ? ["filter"] : []), ...own.live], frozen: own.frozen };
    },
    callbacks: none,
  },
};

/**
 * The oracle of the chat thread's release with no composer: no instance at all.
 */
export const droppedOracles: Readonly<Record<string, Oracle>> = {
  "Chat/Thread": { wanted: () => ({ live: [], frozen: [] }), callbacks: none },
};
