import { Data, Option } from "effect";
import type { Alternative, Schedule, Values } from "./compiled.ts";
import { readsOf } from "./reads.ts";
import { firstDecline, Verdict } from "./turn.ts";
import type { TurnInput } from "./walk-types.ts";

const NO_SCHEDULES: ReadonlyArray<Schedule> = [];

const EMPTY: ReadonlyArray<Alternative> = [];

/**
 * One level of a scope's route: the node it is written on ("" for the scope's root) and its
 * alternatives for the event.
 */
export type Level = { readonly node: string; readonly alternatives: ReadonlyArray<Alternative> };

/**
 * How a scope selects an event: the first alternative whose guards pass, by level from the leaf
 * up; every alternative declined, with each code; no alternative; or a guard that threw.
 */
export type Selected = Data.TaggedEnum<{
  Chosen: { alternative: Alternative; handler: string };
  Declined: { reasons: ReadonlyArray<string> };
  Unhandled: {};
  Defect: { slot: string };
}>;

/**
 * Constructors and matchers for {@link Selected}.
 */
export const Selected = Data.taggedEnum<Selected>();

const lists = (input: TurnInput, path: string) => {
  for (const schedule of input.compiled.states.get(path)?.schedules ?? NO_SCHEDULES)
    if (schedule.armOn.includes(input.tag) || schedule.disarmOn.includes(input.tag)) return true;

  return false;
};

// The implicit "self" of the deepest state on the route whose schedule lists the event in armOn
// or disarmOn.
const implicit = (input: TurnInput) => {
  let node = "";

  for (const path of (input.compiled.states.get(input.state)?.chain ?? []).slice(0, input.from))
    if (lists(input, path)) node = path;

  if (node === "") return Option.none<Level>();

  const alternative: Alternative = {
    at: `trigger:${node}:${input.tag}`,
    target: Option.none(),
    guards: [],
    update: Option.none(),
    actions: [],
    raises: [],
    notifies: [],
    emits: [],
    exit: Option.none(),
  };

  return Option.some<Level>({ node, alternatives: [alternative] });
};

/**
 * Each level from the routed state up to the scope's root, with its written alternatives; with
 * none written, the implicit "self" of a state whose schedule lists the event.
 */
export const levelsOf = (input: TurnInput) => {
  const chain = (input.compiled.states.get(input.state)?.chain ?? []).slice(0, input.from);
  const levels: Array<Level> = [];
  let written = false;

  for (let i = chain.length; i >= 0; i -= 1) {
    const node = i === 0 ? "" : (chain[i - 1] ?? "");
    const level = i === 0 ? input.compiled.root : input.compiled.states.get(node)?.on;
    const alternatives = level?.get(input.tag) ?? EMPTY;

    written ||= alternatives.length > 0;
    // oxlint-disable-next-line lint-bomb/no-allocation-in-loop -- one entry per level of the chain: the turn's route
    levels.push({ node, alternatives });
  }

  return written ? levels : Option.toArray(implicit(input));
};

/**
 * The first alternative of a route whose guards all pass on the scope's view.
 */
export const choose = (
  input: TurnInput,
  levels: ReadonlyArray<Level>,
  view: {
    readonly state: string;
    readonly memory: Values;
    readonly context: Values;
    readonly props: Values;
    readonly copy: Values;
  },
) => {
  const reasons: Array<string> = [];
  const read = readsOf(view, "Guard", { event: input.payload });

  for (const level of levels)
    for (const alternative of level.alternatives) {
      const chosen = Verdict.$match(firstDecline(alternative, level.node, input, read), {
        Pass: () => Option.some(Selected.Chosen({ alternative, handler: level.node })),
        Defect: ({ slot }) => Option.some(Selected.Defect({ slot })),
        Declined: ({ code }) => {
          reasons.push(code);

          return Option.none<Selected>();
        },
      });

      if (Option.isSome(chosen)) return chosen.value;
    }

  return reasons.length > 0 ? Selected.Declined({ reasons }) : Selected.Unhandled();
};
