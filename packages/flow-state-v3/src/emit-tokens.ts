import { Option } from "effect";
import type { PayloadInput, Values } from "./core/compiled.ts";
import { builder } from "./entry.ts";
import { made, madeCallable } from "./made.ts";

/**
 * What an emit token keeps for the compile: the emit's name and its payload's mapper, a constant
 * payload's mapper returning it.
 */
export type EmitInternals = {
  readonly name: string;
  readonly from: Option.Option<(input: PayloadInput) => Values>;
};

/**
 * The emit tokens a body receives, one per declared emit: `emits.X(payload)` for a constant
 * payload, `emits.X.from(f)` to compute it from the part's view.
 */
export const emitTokensOf = (owner: symbol, names: ReadonlyArray<string>) =>
  Object.fromEntries(
    names.map((name) => [
      name,
      madeCallable(
        "emit",
        owner,
        builder(`emits.${name}`, (payload: Values = {}) =>
          made("emit", owner, { name }, {
            name,
            from: Option.some(() => payload),
          } satisfies EmitInternals),
        ),
        {
          name,
          from: builder(`emits.${name}.from`, (map: (input: PayloadInput) => Values) =>
            made("emit", owner, { name }, { name, from: Option.some(map) } satisfies EmitInternals),
          ),
        },
        { name, from: Option.some(() => ({})) } satisfies EmitInternals,
      ),
    ]),
  );
