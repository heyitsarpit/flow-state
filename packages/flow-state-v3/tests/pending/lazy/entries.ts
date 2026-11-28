import type { RuntimeCut } from "../../../src/host/inspect.ts";

/**
 * Each lazy entry's state in a runtime cut, by id (Host R21's `lazyEntries`).
 */
export const entriesOf = (cut: RuntimeCut) =>
  Object.fromEntries(cut.lazyEntries.map((e) => [e.id, e.state] as const));

/**
 * The stored texts whose key names `machine`, by key.
 */
export const storedOf = (stored: ReadonlyMap<string, string>, machine: string) =>
  new Map([...stored].filter(([key]) => key.includes(`/${machine}/`)));
