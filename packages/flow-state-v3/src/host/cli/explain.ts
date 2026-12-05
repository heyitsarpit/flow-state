import { Console, Effect, Option } from "effect";
import { type CheckReason, severityOf } from "../../core/checks.ts";
import { type Code, flowError } from "../../error.ts";
import type { Model } from "../inspect-model.ts";
import { writeJsonOut } from "./envelope.ts";
import {
  codeExplained,
  handlersOf,
  isCode,
  isReason,
  isSilenceable,
  machineExplained,
  reasonExplained,
  reasonRows,
  stateExplained,
  triedBy,
} from "./explain-text.ts";
import { machineIn, modelsAt } from "./graph.ts";
import { currentPaint } from "./text.ts";

/**
 * Options for `flow explain`: the project root, an optional app, the operand (a code, a check's
 * reason, or a machine id with an optional state and event) and the output format.
 */
export type ExplainOptions = {
  readonly projectRoot: string;
  readonly app: Option.Option<string>;
  readonly operands: ReadonlyArray<string>;
  readonly format: "text" | "json";
};

type MachineModel = Model["machines"][number];

const arguments_ = (operands: ReadonlyArray<string>) =>
  flowError([
    {
      code: "InvalidUsage",
      path: ["explain", ...operands],
      details: { reason: "Arguments", name: operands.join(" ") },
    },
  ]);

const printed = (lines: ReadonlyArray<string>) => Console.log(lines.join("\n"));

// What a code or a check's reason means: catalog facts, no app read.
const catalogExplained = Effect.fn("catalogExplained")(function* (
  operand: Code | CheckReason,
  format: "text" | "json",
) {
  const paint = yield* currentPaint;

  if (isCode(operand))
    return yield* format === "json"
      ? writeJsonOut("explain", "completed", { code: operand, reasons: reasonRows(operand) })
      : printed(codeExplained(operand, paint));

  return yield* format === "json"
    ? writeJsonOut("explain", "completed", {
        reason: operand,
        severity: severityOf(operand),
        silenceable: isSilenceable(operand),
      })
    : printed(reasonExplained(operand, paint));
});

// What a state of a machine does with an event: the alternatives it tries, or Unhandled there.
const eventExplained = Effect.fn("eventExplained")(function* (
  machine: MachineModel,
  state: string,
  event: string,
  format: "text" | "json",
) {
  if (format === "json")
    return yield* writeJsonOut("explain", "completed", {
      machine: machine.id,
      state,
      event,
      alternatives: triedBy(machine, state, event),
      handledIn: handlersOf(machine, event),
    });

  return yield* printed(stateExplained(machine, state, event, yield* currentPaint));
});

/**
 * Explains, from the app's Model and the catalog alone, with no guard evaluated and no Story run: a
 * code's reasons with their severities, a check's reason and how to comply, a machine's rules and
 * facts, or what a state of a machine does with an event.
 */
export const explain = Effect.fn("explain")(function* (options: ExplainOptions) {
  const [operand = "", state, event, ...extra] = options.operands;

  if (extra.length > 0 || (state === undefined) !== (event === undefined))
    return yield* Effect.fail(arguments_(options.operands));

  if (state === undefined && (isCode(operand) || isReason(operand)))
    return yield* catalogExplained(operand, options.format);

  // Only what a state does with an event shows its guards, so only it reads the type facts.
  const models = yield* modelsAt(options.projectRoot, options.app, state !== undefined);

  const { machine } = yield* machineIn(models, operand, "explain");

  if (state === undefined || event === undefined)
    return yield* options.format === "json"
      ? writeJsonOut("explain", "completed", { machine })
      : printed(machineExplained(machine, yield* currentPaint));

  if (!machine.states.some((s) => s.path === state))
    return yield* Effect.fail(arguments_(options.operands));

  return yield* eventExplained(machine, state, event, options.format);
});
