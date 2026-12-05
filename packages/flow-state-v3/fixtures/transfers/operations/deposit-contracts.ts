import { Effect, Schema } from "effect";
import { Outcome, transaction } from "../../../src/index.ts";
import { DepositsApi } from "../machines/deposit.ts";
import { BankApi, Declined } from "../services.ts";

export const depositTracked = transaction({
  id: "transfers/deposit-tracked",
  input: { depositId: Schema.String, cents: Schema.Number, parts: Schema.Number },
  key: ["depositId"],
  idempotency: ["depositId"],
  concurrency: "reject",
  progress: Schema.Number,
  services: [DepositsApi],
  commit: (input, context) =>
    Effect.gen(function* () {
      if (input.depositId === "defect-dep") {
        return yield* Effect.die(new Error("deposit sensor crashed"));
      }

      if (input.depositId === "interrupt-dep") {
        return yield* Effect.interrupt;
      }

      if (input.cents > 1000) {
        return yield* Effect.fail(new Declined({ code: "limit" }));
      }

      const api = yield* DepositsApi;
      const count = Math.max(1, input.parts);

      for (let i = 1; i <= count; i++) {
        yield* api
          .part(
            { depositId: input.depositId, part: i, of: count },
            { idempotencyKey: `${context.attempt.id}-${String(i)}` },
          )
          .pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                context.progress(i / count);
              }),
            ),
            Effect.catchTag("NoResponse", (error) => Outcome.unknown(error)),
          );
      }

      return { deposited: true };
    }),
});

export const queuedTransfer = transaction({
  id: "transfers/queued-transfer",
  input: { transferId: Schema.String, cents: Schema.Number },
  key: ["transferId"],
  concurrency: "serialize",
  services: [BankApi],
  commit: (input, context) =>
    BankApi.use((api) => api.transfer(input, { idempotencyKey: context.attempt.id })).pipe(
      Effect.catchTag("NoResponse", (error) => Outcome.unknown(error)),
    ),
});

export const rejectTransfer = transaction({
  id: "transfers/reject-transfer",
  input: { transferId: Schema.String, cents: Schema.Number },
  key: ["transferId"],
  concurrency: "reject",
  services: [BankApi],
  commit: (input, context) =>
    BankApi.use((api) => api.transfer(input, { idempotencyKey: context.attempt.id })).pipe(
      Effect.catchTag("NoResponse", (error) => Outcome.unknown(error)),
    ),
});
