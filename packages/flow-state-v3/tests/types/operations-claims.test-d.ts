import { Effect, Schema } from "effect";
import { describe, expectTypeOf, it } from "vite-plus/test";
import {
  type Attempt,
  definition,
  Flow,
  machine,
  type ReadRow,
  resource,
  transaction,
} from "../../src/index.ts";

// Operations R16 (a cancel's `attempt` option and a write's `Attempt` Schema), R17 (Flow's
// endings as values) and R19 (`resource.get`), each pinned two-sided.

const push = transaction({
  id: "types/operations-claims/push",
  input: { repo: Schema.String, branch: Schema.String },
  key: ["repo"],
  concurrency: "serialize",
  services: [],
  commit: () => Effect.void,
});

const tag = transaction({
  id: "types/operations-claims/tag",
  input: { release: Schema.Number },
  key: ["release"],
  concurrency: "reject",
  services: [],
  commit: () => Effect.void,
});

const head = resource({
  id: "types/operations-claims/head",
  input: { repo: Schema.String },
  key: ["repo"],
  services: [],
  staleTime: 0,
  gcTime: 0,
  lookup: () => Effect.succeed({ head: "a1" }),
});

type PushAttempt = Attempt<
  { readonly repo: string; readonly branch: string },
  { readonly repo: string }
>;

const Queue = definition({
  id: "types/operations-claims/Queue",
  states: ["READY"],
  events: { GiveUp: { repo: Schema.String } },
  internalEvents: { Pushed: {}, Unsure: Flow.uncertain({ attempt: push.Attempt }) },
  memory: {
    unsure: Flow.initial(Schema.NullOr(push.Attempt), null),
    other: Flow.initial(Schema.NullOr(tag.Attempt), null),
    label: Flow.initial(Schema.String, ""),
  },
  operations: ({ E }) => ({
    push: push.outcomes({
      success: E.Pushed,
      failure: {},
      unknown: E.Unsure.from((_, { attempt }) => ({ attempt })),
    }),
  }),
});

describe("Operations R16: a write's Attempt Schema and a cancel's attempt option", () => {
  it("Operations R16: `push.Attempt` decodes exactly the write's own Attempt", () => {
    expectTypeOf<typeof push.Attempt.Type>().toEqualTypeOf<PushAttempt>();
    // @ts-expect-error Operations R16: another write's Attempt is not this write's
    expectTypeOf<typeof push.Attempt.Type>().toEqualTypeOf<typeof tag.Attempt.Type>();
  });

  it("Operations R16: the option takes this write's Attempt or null, with no annotation", () => {
    machine(Queue, ({ S, O }) => ({
      default: S.READY,
      on: {
        GiveUp: {
          actions: [
            O.push.cancel(({ event }) => ({ repo: event.repo }), {
              attempt: ({ memory }) => memory.unsure,
            }),
          ],
        },
        Pushed: {},
        Unsure: {},
      },
    }));
  });

  it("Operations R16: the option refuses another write's Attempt and a bare id", () => {
    const attempt = ({ memory }: { readonly memory: typeof Queue.Memory.Type }) => memory.unsure;

    expectTypeOf<ReturnType<typeof attempt>>().toEqualTypeOf<PushAttempt | null>();
    machine(Queue, ({ S, O }) => {
      const byKey = O.push.cancel(() => ({ repo: "flow" }));

      expectTypeOf(
        O.push.cancel(() => ({ repo: "flow" }), { attempt: ({ memory }) => memory.unsure }),
      ).toEqualTypeOf(byKey);

      return {
        default: S.READY,
        on: {
          GiveUp: {
            actions: [
              O.push.cancel(({ event }) => ({ repo: event.repo }), {
                // @ts-expect-error Operations R16: a handle of another write names none of this one's
                attempt: ({ memory }) => memory.other,
              }),
              O.push.cancel(({ event }) => ({ repo: event.repo }), {
                // @ts-expect-error Operations R16: a string is not a handle
                attempt: ({ memory }) => memory.label,
              }),
            ],
          },
          Pushed: {},
          Unsure: {},
        },
      };
    });
  });
});

describe("Operations R17: Flow's endings are values", () => {
  it("Operations R17: Flow.NotSent's type is the decline tags, by `_tag`", () => {
    expectTypeOf<typeof Flow.NotSent.Type>().toEqualTypeOf<
      | { readonly _tag: "Cancelled" }
      | { readonly _tag: "Restored" }
      | { readonly _tag: "Rejected" }
      | { readonly _tag: "StorageFailure" }
      | { readonly _tag: "Disposed" }
      | { readonly _tag: "NoPersistence" }
      | { readonly _tag: "Unencodable" }
    >();
    expectTypeOf<Flow.NotSent>().toEqualTypeOf<typeof Flow.NotSent.Type>();
    expectTypeOf(Flow.NotSent.cases.Cancelled.make({})).toEqualTypeOf<{
      readonly _tag: "Cancelled";
    }>();
    // @ts-expect-error Operations R17: Flow has no timeout reason
    void Flow.NotSent.cases.Timeout;
  });

  it("Operations R17: Flow.Unknown's value types the nine unknown tags the mapper receives", () => {
    expectTypeOf<typeof Flow.Unknown.Type>().toEqualTypeOf<Flow.Unknown>();
    expectTypeOf(Flow.Unknown.cases.Outcome.make({ error: "late" })).toEqualTypeOf<{
      readonly _tag: "Outcome";
      readonly error: unknown;
    }>();
    // @ts-expect-error Operations R17: Outcome carries its error
    Flow.Unknown.cases.Outcome.make({});
  });
});

describe("Operations R17: a notSent: mapper receives a Flow.NotSent", () => {
  it("Operations R17: the mapper's value is the Flow.NotSent tagged union (limit pin until the build)", () => {
    push.outcomes({
      success: Queue.E.Pushed,
      failure: {},
      notSent: Queue.E.Pushed.from((sent) => {
        // Today's limit, which T172's build flips: the mapper receives `{ why }`.
        expectTypeOf(sent).toEqualTypeOf<{ readonly why: Flow.NotSent["_tag"] }>();
        // @ts-expect-error T172 builds notSent: the mapper receives `{ why }` until then
        expectTypeOf(sent).toEqualTypeOf<Flow.NotSent>();

        return {};
      }),
      unknown: Queue.E.Unsure.from((_, { attempt }) => ({ attempt })),
    });
  });
});

describe("Operations R19: resource.get reads a snapshot's store passively", () => {
  it("Operations R19: it takes the resource's input and gives its row or undefined", () => {
    expectTypeOf(head.get).parameter(1).toEqualTypeOf<{ readonly repo: string }>();
    expectTypeOf<ReturnType<typeof head.get>>().toEqualTypeOf<
      ReadRow<{ head: string }, never, { readonly repo: string }> | undefined
    >();
    // @ts-expect-error Operations R19: an input field the resource does not declare
    head.get({ state: "READY" }, { repo: "flow", branch: "main" });
  });
});
