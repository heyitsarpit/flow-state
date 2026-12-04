// Errors guide
import assert from "node:assert/strict";
import { Effect, Layer, Result } from "effect";
import { app, FlowError, render, renderAll, runtimeSetup } from "flow-state";
import { BankLive, Deposit, DepositMachine } from "../bank/index.ts";

// [!region catch-intake]
const handleWebhook = () => {
  // @ts-expect-error wrong payload type at webhook boundary
  const checked = Result.try(() => Deposit.E.Send({ cents: "bad" })); // [!code hl]

  if (Result.isFailure(checked) && checked.failure instanceof FlowError) {
    return renderAll(checked.failure, "terse");
  }

  return "accepted";
};
// [!endregion catch-intake]

// [!region boot-app]
export const bootBrokenApp = Effect.gen(function* () {
  const setup = runtimeSetup({
    app: app({ id: "guide/errors-broken", machines: { deposit: DepositMachine } }),
    services: Layer.mergeAll(BankLive, Layer.effectDiscard(Effect.fail("no database"))),
  });

  const error = yield* Effect.flip(setup.construct().ready()); // [!code hl]

  if (error instanceof FlowError) {
    return render(error.diagnostics[0], "text");
  }

  return "ok";
});
// [!endregion boot-app]

// [!region format-log]
const formatForLog = (error: FlowError, dev: boolean) => {
  if (dev) return renderAll(error, "text"); // full text summary + cause + guide

  renderAll(error, "terse"); // one line per diagnostic, \uXXXX escaped // [!code hl]

  return renderAll(error, "json"); // single JSON array for structured logging
};
// [!endregion format-log]

const errorsApp = app({
  id: "guide/errors-ok",
  machines: { deposit: DepositMachine },
});

export const proveErrors = Effect.gen(function* () {
  const webhookResult = handleWebhook();
  assert.ok(webhookResult.length > 0);

  const setup = runtimeSetup({
    app: errorsApp,
    services: Layer.mergeAll(BankLive, Layer.effectDiscard(Effect.fail("no database"))),
  });

  const err = yield* Effect.flip(setup.construct().ready());
  assert.ok(err instanceof FlowError && formatForLog(err, true).length > 0);
});
