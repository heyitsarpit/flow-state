import { Option, Result } from "effect";
import { callSlot } from "./compiled.ts";
import { type Active, asOptionalSingleInput, readKeyOf } from "./placings.ts";
import type { StreamOp } from "./stream-bookmarks.ts";
import type { Tx } from "./tx.ts";
import { type Incarnation, type Issue, IssueSource } from "./world.ts";

// A placement's issue, kept while its select's last run gives it; a refusal is recorded too.
const recordPlacementIssue = (
  tx: Tx,
  incarnation: Incarnation,
  operation: string,
  issue: { readonly code: "Defect" | "UserClosure" | "SelectedNoKey"; readonly slot: string },
  hName: string,
  nextPlacementIssues: Map<string, Issue>,
) => {
  nextPlacementIssues.set(hName, {
    source: IssueSource.Placement({ operation }),
    code: issue.code,
    slot: Option.some(issue.slot),
  });
  tx.refuse(
    incarnation.actor,
    { code: issue.code, slot: Option.some(issue.slot) },
    Option.some({ operation, attempt: Option.none() }),
  );
};

/**
 * A stream placement's input and key text, read from its select once per decision; a select that
 * throws keeps what it placed and records `UserClosure`; one that names no key places nothing and
 * records `SelectedNoKey`; a key with no valid form records a placement `Defect`.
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
    recordPlacementIssue(
      tx,
      incarnation,
      entry.holder.operation,
      { code: "UserClosure", slot: rawResult.failure },
      hName,
      nextPlacementIssues,
    );

    return Option.none();
  }

  if (Option.isNone(rawResult.success)) {
    recordPlacementIssue(
      tx,
      incarnation,
      entry.holder.operation,
      { code: "SelectedNoKey", slot: entry.placing.select.slot },
      hName,
      nextPlacementIssues,
    );

    return Option.none();
  }

  const admitted = tx.env.admit(rawResult.success.value);
  const kt = readKeyOf(op, admitted);

  if (Option.isNone(kt)) {
    recordPlacementIssue(
      tx,
      incarnation,
      entry.holder.operation,
      { code: "Defect", slot: entry.placing.select.slot },
      hName,
      nextPlacementIssues,
    );

    return Option.none();
  }

  nextPlacementIssues.delete(hName);

  return Option.some({ keyText: kt.value, input: admitted });
};
