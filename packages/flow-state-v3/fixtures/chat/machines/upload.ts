import { Schema } from "effect";
import { Flow, trait } from "../../../src/index.ts";
import { upload } from "../operations/writes.ts";

/**
 * One file attached to the message being written, placed once per attachment: its ref, how many
 * chunks it has, and whether it was sent or stopped. It starts sending as soon as it is attached;
 * stopping interrupts the chunk on the wire; an upload whose end is unknown is sent again on retry,
 * at most twice, while an attachment with nothing to send again passes the retry by. A removed
 * attachment is worth nothing, so an attachment that ends any way but by its own finish releases
 * its upload.
 */
export const Upload = trait(
  {
    id: "Chat/Upload",
    hostEvents: { Stop: {}, Retry: {} },
    internalEvents: { Begin: {}, Uploaded: {}, Unsure: Flow.uncertain({}) },
    memory: {
      ref: Flow.input(Schema.String),
      chunks: Flow.input(Schema.Number),
      sent: Flow.initial(Schema.Boolean, false),
      stopped: Flow.initial(Schema.Boolean, false),
    },
    operations: ({ E }) => ({
      upload: upload.outcomes({ success: E.Uploaded, failure: {}, unknown: E.Unsure }),
    }),
    schedules: { begin: {} },
  },
  ({ E, O }) => ({
    schedules: { begin: { schedule: "0 millis", send: E.Begin, armOn: [Flow.entry] } },
    on: {
      Begin: {
        actions: [
          O.upload.commit(({ memory }) => ({ uploadId: memory.ref, chunks: memory.chunks })),
        ],
      },
      Uploaded: { updateMemory: () => ({ sent: true }) },
      Unsure: { updateMemory: () => ({ stopped: true }) },
      Stop: {
        updateMemory: () => ({ stopped: true }),
        actions: [O.upload.cancel(({ memory }) => ({ uploadId: memory.ref }))],
      },
      Retry: [
        {
          guard: [O.upload.retryable(({ memory }) => ({ uploadId: memory.ref }), { times: 2 })],
          updateMemory: () => ({ stopped: false }),
          actions: [O.upload.retry(({ memory }) => ({ uploadId: memory.ref }))],
        },
        {},
      ],
    },
    whenAbandoned: [O.upload.cancel],
  }),
);
