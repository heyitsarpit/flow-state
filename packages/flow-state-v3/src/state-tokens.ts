import { Predicate, Schema } from "effect";
import type { Values } from "./core/compiled.ts";
import { atOrBelow } from "./core/tree.ts";
import { type TreeNode, isPrivate, schemaOfField } from "./construction.ts";
import type { Field } from "./flow.ts";
import { entry } from "./entry.ts";
import type { Reader } from "./flow.ts";
import { type Container, made } from "./made.ts";
import type { StateRead } from "./tokens.ts";

const readOf = (read: StateRead) => (Predicate.isString(read) ? read : read.state);

const childUnder = (path: string, read: StateRead) => {
  const state = readOf(read);
  const depth = path === "" ? 0 : path.split(".").length;

  return path === "" || atOrBelow(state, path) ? state.split(".")[depth] : undefined;
};

// What a state token reads: whether a snapshot is at its state or below it, and its active child.
const stateReads = (path: string) => ({
  is: entry(`S.${path}.is`, (read: StateRead) => atOrBelow(readOf(read), path)),
  child: entry(`S.${path}.child`, (read: StateRead) => childUnder(path, read)),
});

// The definition a context read comes from: by identity and by id.
type Origin = { readonly owner: symbol; readonly provider: string };

/**
 * What a state, history, memory or state-name token keeps for the core: its path or field, and how
 * a context slot reads it.
 */
export type TokenInternals = { readonly path: string; readonly reader: Reader };

// A state token: its reads and a compound's children beside them, read as context as true at the
// state or below it.
const stateToken = (path: string, face: Container, origin: Origin) =>
  made("state", origin.owner, face, {
    path,
    reader: { ...origin, schema: Schema.Boolean, read: { kind: "state", path } },
  } satisfies TokenInternals);

// The S tokens of a tree, a compound's children under it, with the path of each state and history
// token by identity, for the compile of the definition's machines.
export const tokenTree = (
  nodes: ReadonlyArray<TreeNode>,
  paths: ReadonlyArray<string>,
  origin: Origin,
) => {
  const byPath = new Map(nodes.map((n) => [n.path, n]));
  // FLOW_STATE_ALLOW_UNKNOWN: a made token, recognised by identity.
  const tokens = new Map<unknown, string>();
  // FLOW_STATE_ALLOW_UNKNOWN: a made token, recognised by identity.
  const histories = new Map<unknown, string>();

  const historyOf = (path: string) => {
    const history = made("history", origin.owner, {}, { path });

    histories.set(history, path);

    return history;
  };

  // RETURN_TYPE: recursive: each state's token by name, a compound's children under it.
  const build = (list: ReadonlyArray<string>): Values =>
    Object.fromEntries(
      list.map((path) => {
        const node = byPath.get(path);
        const kids = node?.children ?? [];

        const token = stateToken(
          path,
          kids.length === 0
            ? stateReads(path)
            : { ...build(kids), ...stateReads(path), history: historyOf(path) },
          origin,
        );

        tokens.set(token, path);

        return [node?.name ?? path, token];
      }),
    );

  const S = {
    ...build(paths),
    root: { child: entry("S.root.child", (read: StateRead) => childUnder("", read)) },
  };

  return { S, tokens, histories };
};

/**
 * Builds the non-private memory tokens `D.M` from declared memory fields and provider origin.
 */
export const memoryTokensOf = (
  memory: Readonly<Record<string, Field>>,
  origin: { readonly owner: symbol; readonly provider: string },
) =>
  Object.fromEntries(
    Object.entries(memory).flatMap(([name, field]) =>
      isPrivate(field)
        ? []
        : [
            [
              name,
              made("memory", origin.owner, {}, {
                path: name,
                reader: {
                  ...origin,
                  schema: schemaOfField(field),
                  read: { kind: "memory", field: name },
                },
              } satisfies TokenInternals),
            ],
          ],
    ),
  );
