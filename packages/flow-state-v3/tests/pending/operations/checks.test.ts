import { Effect, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { PayMachine } from "../../../fixtures/services/shop/machines/pay.ts";
import { ThreadMachine } from "../../../fixtures/chat/machines/thread.ts";
import {
  definition,
  Flow,
  FlowError,
  machine,
  resource,
  trait,
  transaction,
} from "../../../src/index.ts";
import { loose } from "../../../src/test/loose.ts";
import { started } from "../../refusals.ts";

// One must-flag and one must-not-flag case per check, from Operations R18 (DuplicatePlacement,
// VerbMismatch, KeyRequired) and Types R16 (ReservedField for a copy's `key` and `item`). Each
// shape a real app would not keep is built here, as a refused shape is.

// Each construction diagnostic's reason, or none when it builds.
const reasons = (construct: () => unknown) => {
  try {
    started(construct);
  } catch (error) {
    if (error instanceof FlowError)
      return error.diagnostics.map((d) => String(d.details["reason"] ?? d.code));

    throw error;
  }

  return [];
};

const listing = resource({
  id: "checks/listing",
  input: { id: Schema.String },
  key: ["id"],
  services: [],
  staleTime: "1 minute",
  gcTime: "1 minute",
  lookup: () => Effect.succeed({ title: "a" }),
});

const save = transaction({
  id: "checks/save",
  input: { id: Schema.String },
  key: ["id"],
  concurrency: "reject",
  services: [],
  commit: () => Effect.void,
});

const archive = transaction({
  id: "checks/archive",
  input: { id: Schema.String },
  key: ["id"],
  concurrency: "reject",
  services: [],
  commit: () => Effect.void,
});

const Viewer = definition({
  id: "checks/Viewer",
  states: [{ OPEN: ["LIST", "DETAIL"] }],
  events: { Show: {}, Leave: {}, Again: {} },
  internalEvents: {
    Seen: { title: Schema.String },
    Unseen: {},
    Saved: {},
    SaveUnsure: Flow.uncertain({}),
    Unsure: Flow.uncertain({}),
  },
  memory: { id: Flow.initial(Schema.String, "x") },
  operations: ({ E }) => ({
    seen: listing.outcomes({
      value: E.Seen.from((v) => ({ title: v.title })),
      failure: { Defect: E.Unseen, Interrupted: E.Unseen },
    }),
    looked: listing.outcomes({
      success: E.Seen.from((v) => ({ title: v.title })),
      failure: { Defect: E.Unseen, Interrupted: E.Unseen },
    }),
    save: save.outcomes({ success: E.Saved, failure: {}, unknown: E.SaveUnsure }),
    archive: archive.outcomes({ success: E.Saved, failure: {}, unknown: E.Unsure }),
  }),
});

const byId = ({ memory }: { readonly memory: typeof Viewer.Memory.Type }) => ({ id: memory.id });

// The handlers every Viewer body needs, so each case names only what it tests.
const quiet = { Seen: {}, Unseen: {}, Saved: {}, SaveUnsure: {}, Unsure: {}, Again: {} };

describe("DuplicatePlacement (Operations R18)", () => {
  it("Operations R18: one operation placed twice in one state's activities is refused", () => {
    expect(
      reasons(() =>
        machine(Viewer, ({ S, O }) => ({
          default: S.OPEN,
          on: { ...quiet, Show: {}, Leave: {} },
          states: {
            OPEN: {
              default: S.OPEN.LIST,
              states: {
                LIST: { activities: [O.seen.subscribe(byId), O.seen.subscribe(byId)] },
                DETAIL: {},
              },
            },
          },
        })),
      ),
    ).toContain("DuplicatePlacement");
  });

  it("Operations R18: one operation placed in a state and in its ancestor is refused", () => {
    expect(
      reasons(() =>
        machine(Viewer, ({ S, O }) => ({
          default: S.OPEN,
          on: { ...quiet, Show: {}, Leave: {} },
          states: {
            OPEN: {
              default: S.OPEN.LIST,
              activities: [O.seen.subscribe(byId)],
              states: { LIST: { activities: [O.seen.subscribe(byId)] }, DETAIL: {} },
            },
          },
        })),
      ),
    ).toContain("DuplicatePlacement");
  });

  it("Operations R18 (must-not): one operation placed in two sibling states is not refused", () => {
    expect(
      reasons(() =>
        machine(Viewer, ({ S, O }) => ({
          default: S.OPEN,
          on: { ...quiet, Show: {}, Leave: {} },
          states: {
            OPEN: {
              default: S.OPEN.LIST,
              states: {
                LIST: { activities: [O.seen.subscribe(byId)] },
                DETAIL: { activities: [O.seen.subscribe(byId)] },
              },
            },
          },
        })),
      ),
    ).not.toContain("DuplicatePlacement");
  });
});

// A handle as an untyped caller reaches it: the members of `like`, which the types keep from it.
// RETURN_TYPE: the untyped handle seen as `like`'s type, which inference cannot give a loose value.
const asPlaced = <L>(handle: unknown, _like: L): L => loose(handle);

describe("VerbMismatch (Operations R18)", () => {
  it("Operations R18: a resource mapped by success and placed with subscribe is refused", () => {
    expect(
      reasons(() =>
        machine(Viewer, ({ S, O }) => ({
          default: S.OPEN,
          on: { ...quiet, Show: {}, Leave: {} },
          states: {
            OPEN: {
              default: S.OPEN.LIST,
              states: {
                LIST: { activities: [asPlaced(O.looked, O.seen).subscribe(byId)] },
                DETAIL: {},
              },
            },
          },
        })),
      ),
    ).toContain("VerbMismatch");
  });

  it("Operations R18: a resource mapped by value and asked with lookup is refused", () => {
    expect(
      reasons(() =>
        machine(Viewer, ({ S, O }) => ({
          default: S.OPEN,
          on: { ...quiet, Show: { actions: [asPlaced(O.seen, O.looked).lookup(byId)] }, Leave: {} },
          states: { OPEN: { default: S.OPEN.LIST, states: { LIST: {}, DETAIL: {} } } },
        })),
      ),
    ).toContain("VerbMismatch");
  });

  it("Operations R18 (must-not): a domain read's value asked with lookup is no verb mismatch (chat's thread)", () => {
    expect(reasons(() => ThreadMachine)).toEqual([]);
  });
});

describe("KeyRequired (Operations R18)", () => {
  it("Operations R18: a key-less cancel of a keyed write in a public event's handler is refused", () => {
    expect(
      reasons(() =>
        machine(Viewer, ({ S, O }) => ({
          default: S.OPEN,
          on: { ...quiet, Show: {}, Leave: { actions: [O.save.cancel] } },
          states: { OPEN: { default: S.OPEN.LIST, states: { LIST: {}, DETAIL: {} } } },
        })),
      ),
    ).toContain("KeyRequired");
  });

  it("Operations R18: a key-less retryable of a keyed write guarding a public event is refused", () => {
    expect(
      reasons(() =>
        machine(Viewer, ({ S, O }) => ({
          default: S.OPEN,
          on: {
            ...quiet,
            Show: {},
            Leave: {},
            Again: { guard: [O.save.retryable({ times: 2 })], actions: [O.save.retry(byId)] },
          },
          states: { OPEN: { default: S.OPEN.LIST, states: { LIST: {}, DETAIL: {} } } },
        })),
      ),
    ).toContain("KeyRequired");
  });

  it("Operations R18: a key-less retry in the handler of an event two writes map is refused", () => {
    expect(
      reasons(() =>
        machine(Viewer, ({ S, O }) => ({
          default: S.OPEN,
          on: { ...quiet, Show: {}, Leave: {}, Saved: { actions: [O.save.retry] } },
          states: { OPEN: { default: S.OPEN.LIST, states: { LIST: {}, DETAIL: {} } } },
        })),
      ),
    ).toContain("KeyRequired");
  });

  it("Operations R18: a key-less idle of a keyed write, as an untyped caller writes it, is refused", () => {
    expect(
      reasons(() =>
        machine(Viewer, ({ S, O }) => {
          const keylessIdle = asPlaced(O.save.idle, () => O.save.retryable({ times: 1 }));

          return {
            default: S.OPEN,
            on: { ...quiet, Show: {}, Leave: {}, Again: { guard: [keylessIdle()] } },
            states: { OPEN: { default: S.OPEN.LIST, states: { LIST: {}, DETAIL: {} } } },
          };
        }),
      ),
    ).toContain("KeyRequired");
  });

  it("Operations R18 (must-not): a key-less retry in the handler of the write's own unknown is not refused", () => {
    expect(
      reasons(() =>
        machine(Viewer, ({ S, O }) => ({
          default: S.OPEN,
          on: { ...quiet, Show: {}, Leave: {}, SaveUnsure: { actions: [O.save.retry] } },
          states: { OPEN: { default: S.OPEN.LIST, states: { LIST: {}, DETAIL: {} } } },
        })),
      ),
    ).not.toContain("KeyRequired");
  });

  it("Operations R18 (must-not): Pay's key-less void cancel in its own unknown's handler, and chat's release on leave, are not refused", () => {
    expect(reasons(() => PayMachine)).toEqual([]);
    expect(reasons(() => ThreadMachine)).toEqual([]);
  });
});

// A row trait whose one memory field is named `field`.
const rowTrait = (field: string) =>
  trait(
    loose({ id: `checks/Row-${field}`, memory: { [field]: Flow.initial(Schema.String, "") } }),
    () => loose({}),
  );

// A board placing the row trait once per row, or once.
const board = (field: string, each: boolean) =>
  definition(
    loose({
      id: `checks/Board-${field}-${each ? "each" : "once"}`,
      states: ["READY"],
      events: {},
      memory: { lines: Flow.initial(Schema.Array(Schema.Struct({ id: Schema.String })), []) },
      traits: {
        line: each
          ? rowTrait(field).each(loose({ of: "lines", by: "id", max: 10 }))
          : rowTrait(field),
      },
    }),
  );

describe("ReservedField for a copy's memory (Types R16)", () => {
  it("Types R16: a trait whose memory names `key`, or `item`, placed with .each is refused", () => {
    expect(reasons(() => board("key", true))).toContain("ReservedField");
    expect(reasons(() => board("item", true))).toContain("ReservedField");
  });

  it("Types R16 (must-not): the same trait placed once, and a field named keyName placed with .each, are not refused", () => {
    expect(reasons(() => board("key", false))).toEqual([]);
    expect(reasons(() => board("keyName", true))).toEqual([]);
  });
});
