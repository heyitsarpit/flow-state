import { Option, Result } from "effect";
import { callSlot } from "./compiled.ts";
import { type Active, asOptionalSingleInput, readKeyOf } from "./placings.ts";
import type { StreamOp } from "./stream-bookmarks.ts";
import type { Tx } from "./tx.ts";
import { type Incarnation, type Issue, IssueSource } from "./world.ts";

const recordPlacementDefect = (
  tx: Tx,
  incarnation: Incarnation,
  operation: string,
  slot: string,
  hName: string,
  nextPlacementIssues: Map<string, Issue>,
) => {
  nextPlacementIssues.set(hName, {
    source: IssueSource.Placement({ operation }),
    code: "Defect",
    slot: Option.some(slot),
  });
  tx.refuse(
    incarnation.actor,
    { code: "Defect", slot: Option.some(slot) },
    Option.some({ operation, attempt: Option.none() }),
  );
};

/**
 * A stream placement's input and key text, read from its select once per decision; a select that
 * throws or yields no key records a placement `Defect` and places nothing.
 */
export const resolvePlacementInput = (
  tx: Tx,
  incarnation: Incarnation,
  op: StreamOp,
  entry: Active,
  hName: string,
  nextPlacementIssues: Map<string, Issue>,
) => {
  const rawResult = Option.match(entry.input, {
    onNone: () =>
      asOptionalSingleInput(entry.placing.select.slot, callSlot(entry.placing.select, entry.view)),
    onSome: (inputRes) => Result.map(inputRes, Option.some),
  });

  if (Result.isFailure(rawResult)) {
    recordPlacementDefect(
      tx,
      incarnation,
      entry.holder.operation,
      rawResult.failure,
      hName,
      nextPlacementIssues,
    );

    return Option.none();
  }

  if (Option.isNone(rawResult.success)) {
    nextPlacementIssues.delete(hName);

    return Option.none();
  }

  const admitted = tx.env.admit(rawResult.success.value);
  const kt = readKeyOf(op, admitted);

  if (Option.isNone(kt)) {
    recordPlacementDefect(
      tx,
      incarnation,
      entry.holder.operation,
      entry.placing.select.slot,
      hName,
      nextPlacementIssues,
    );

    return Option.none();
  }

  nextPlacementIssues.delete(hName);

  return Option.some({ keyText: kt.value, input: admitted });
};
