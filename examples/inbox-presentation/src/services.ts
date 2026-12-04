import { Context, Effect, Exit, Layer, Schema } from "effect";
import { Fake } from "flow-state/testing";

export class ReplyNetworkError extends Schema.TaggedError<ReplyNetworkError>()(
  "ReplyNetworkError",
  { why: Schema.String },
) {}

export const ReplyReceipt = Schema.Struct({
  replyId: Schema.String,
  sentAt: Schema.String,
});

export type ReplyReceipt = typeof ReplyReceipt.Type;

export class SupportApi extends Context.Service<
  SupportApi,
  {
    readonly sendReply: (
      input: { readonly threadId: string; readonly body: string },
      options: { readonly idempotencyKey: string },
    ) => Effect.Effect<ReplyReceipt, ReplyNetworkError>;
  }
>()("SupportDesk/SupportApi") {}

export type LiveNetworkState = {
  readonly simulateFailure: boolean;
  readonly totalRequests: number;
  readonly uniqueDeliveries: number;
  readonly lastIdempotencyKey: string;
  readonly lastOutcome: string;
};

type NetworkListener = () => void;

const createLiveNetworkSimulator = () => {
  const listeners = new Set<NetworkListener>();
  const acceptedByKey = new Map<string, ReplyReceipt>();
  let sequence = 400;

  let snapshot: LiveNetworkState = {
    simulateFailure: false,
    totalRequests: 0,
    uniqueDeliveries: 0,
    lastIdempotencyKey: "",
    lastOutcome: "Ready",
  };

  const notify = () => {
    for (const listener of listeners) listener();
  };

  const update = (patch: Partial<LiveNetworkState>) => {
    snapshot = { ...snapshot, ...patch };
    notify();
  };

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: NetworkListener) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    setSimulateFailure: (simulateFailure: boolean) => {
      update({
        simulateFailure,
        lastOutcome: simulateFailure
          ? "Fault injected: next reply drops response after delivery"
          : "Healthy: server responses enabled",
      });
    },
    reset: () => {
      acceptedByKey.clear();
      sequence = 400;
      snapshot = {
        simulateFailure: snapshot.simulateFailure,
        totalRequests: 0,
        uniqueDeliveries: 0,
        lastIdempotencyKey: "",
        lastOutcome: "Ready",
      };
      notify();
    },
    handleSendReply: (
      _input: { readonly threadId: string; readonly body: string },
      idempotencyKey: string,
    ): Effect.Effect<ReplyReceipt, ReplyNetworkError> =>
      Effect.gen(function* () {
        yield* Effect.sleep("360 millis");

        const existing = acceptedByKey.get(idempotencyKey);
        const totalRequests = snapshot.totalRequests + 1;

        if (existing !== undefined) {
          if (snapshot.simulateFailure) {
            update({
              totalRequests,
              lastIdempotencyKey: idempotencyKey,
              lastOutcome: `Dropped response again for ${idempotencyKey} (idempotent record kept)`,
            });

            return yield* Effect.fail(
              new ReplyNetworkError({ why: "503 Gateway Timeout (response lost)" }),
            );
          }

          update({
            totalRequests,
            lastIdempotencyKey: idempotencyKey,
            lastOutcome: `Idempotent replay hit for ${idempotencyKey} (0 duplicates created)`,
          });

          return existing;
        }

        sequence += 1;
        const receipt: ReplyReceipt = {
          replyId: `r-${String(sequence)}`,
          sentAt: "Just now",
        };
        acceptedByKey.set(idempotencyKey, receipt);
        const uniqueDeliveries = snapshot.uniqueDeliveries + 1;

        if (snapshot.simulateFailure) {
          update({
            totalRequests,
            uniqueDeliveries,
            lastIdempotencyKey: idempotencyKey,
            lastOutcome: `Server accepted ${receipt.replyId} under ${idempotencyKey}, then response dropped`,
          });

          return yield* Effect.fail(
            new ReplyNetworkError({ why: "503 Gateway Timeout (response lost)" }),
          );
        }

        update({
          totalRequests,
          uniqueDeliveries,
          lastIdempotencyKey: idempotencyKey,
          lastOutcome: `Delivered ${receipt.replyId} (${idempotencyKey})`,
        });

        return receipt;
      }),
  };
};

export const liveNetworkSimulator = createLiveNetworkSimulator();

export const SupportLive = Layer.succeed(SupportApi, {
  sendReply: (input, { idempotencyKey }) =>
    liveNetworkSimulator.handleSendReply(input, idempotencyKey),
});

const DeliveryRecord = Schema.Struct({
  threadId: Schema.String,
  replyId: Schema.String,
  body: Schema.String,
});

const ServerTruth = Schema.Struct({
  deliveries: Schema.Array(DeliveryRecord),
  nextSeq: Schema.Number,
});

type ServerTruth = typeof ServerTruth.Type;

export const SupportServer = Fake.server("SupportServer", {
  truth: ServerTruth,
  initial: { deliveries: [], nextSeq: 100 },
  endpoints: {
    sendReply: Fake.call({
      idempotencyKey: "key",
      request: {
        threadId: Schema.String,
        body: Schema.String,
        key: Schema.String,
      },
      success: ReplyReceipt,
      failure: Schema.Never,
      handle: (truth: ServerTruth, { threadId, body }) => {
        const nextSeq = truth.nextSeq + 1;
        const replyId = `r-${String(nextSeq)}`;
        const sentAt = "14:22";

        return {
          truth: {
            nextSeq,
            deliveries: [...truth.deliveries, { threadId, replyId, body }],
          },
          exit: Exit.succeed({ replyId, sentAt }),
        };
      },
    }),
  },
  lost: () => new ReplyNetworkError({ why: "503 Connection dropped before response" }),
});

export const SupportFake = Layer.effect(
  SupportApi,
  Effect.map(SupportServer, (server) => ({
    sendReply: (input, { idempotencyKey }) =>
      server.sendReply({ ...input, key: idempotencyKey }),
  })),
);
