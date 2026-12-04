// Errors guide
import { Effect } from "effect";
import { ProofFailed } from "./parts/proof.ts";

// [!region full]
import { Layer, Result } from "effect";
import { app, FlowError, render, renderAll, runtimeSetup } from "flow-state";
import { BankLive, Deposit, DepositMachine } from "../bank/index.ts";

// [!region catch-intake]
// The type says `cents` is a number; a JSON body from the wire may say otherwise.
const handleWebhook = (body: { readonly cents: number }) => {
  const checked = Result.try(() => Deposit.E.Send(body)); // [!code hl]

  if (Result.isSuccess(checked)) return "accepted";

  return checked.failure instanceof FlowError
    ? renderAll(checked.failure, "terse")
    : "unexpected throw";
};
// [!endregion catch-intake]

// [!region boot-app]
const brokenSetup = runtimeSetup({
  app: app({ id: "guide/errors-broken", machines: { deposit: DepositMachine } }),
  services: Layer.mergeAll(BankLive, Layer.effectDiscard(Effect.fail("no database"))),
});

export const bootBrokenApp = Effect.gen(function* () {
  const error = yield* Effect.flip(brokenSetup.construct().ready()); // [!code hl]

  if (error instanceof FlowError) {
    return render(error.diagnostics[0], "text");
  }

  return "ok";
});
// [!endregion boot-app]

// [!region format-log]
const formatForLog = (error: FlowError, production: boolean) =>
  production
    ? renderAll(error, "json") // one JSON array for structured logging
    : renderAll(error, "text"); // summary and guide; neither format prints error.cause

const logLineFor = (error: FlowError) => formatForLog(error, process.env.NODE_ENV === "production");
// [!endregion format-log]
// [!endregion full]

export const proveErrors = Effect.gen(function* () {
  // oxlint-disable-next-line lint-bomb/no-shallow-json-domain-cast, lint-bomb/require-safety-comment-for-type-assertion, typescript/no-unsafe-type-assertion -- the proof sends a wire body its type does not describe
  const wire = JSON.parse('{"cents":"bad"}') as { readonly cents: number };
  const rejected = handleWebhook(wire);

  if (rejected === "accepted" || rejected === "unexpected throw")
    return yield* new ProofFailed({ message: `the webhook body was not refused: ${rejected}` });

  if (handleWebhook({ cents: 500 }) !== "accepted")
    return yield* new ProofFailed({ message: "a valid webhook body was refused" });

  const error = yield* Effect.flip(brokenSetup.construct().ready());

  if (!(error instanceof FlowError))
    return yield* new ProofFailed({ message: "the broken boot did not fail with a FlowError" });

  if (formatForLog(error, true).length === 0 || logLineFor(error).length === 0)
    return yield* new ProofFailed({ message: "a diagnostic rendered as nothing" });
});
