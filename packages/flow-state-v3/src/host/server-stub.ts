import { flowError, raise } from "../error.ts";

export type { Hydration } from "./hydration-envelope.ts";

const serverOnly = () =>
  raise(
    flowError([
      {
        code: "ServerOnlyImport",
        path: ["flow-state/server"],
        details: { name: "flow-state/server" },
      },
    ]),
  );

/**
 * Client stub for `dehydrate`: evaluating `flow-state/server` outside a server condition throws
 * `FlowError` `ServerOnlyImport` before any server work starts.
 */
export const dehydrate = () => serverOnly();

serverOnly();
