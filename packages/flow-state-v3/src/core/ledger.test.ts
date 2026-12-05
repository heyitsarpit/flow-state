import { ROOT } from "./instances.ts";
import { makeFreezer } from "./frozen.ts";
import { Evidence } from "./evidence.ts";
import { Fate } from "./fate.ts";
import assert from "node:assert/strict";
import { Brand, Effect, Option, Result, Schema } from "effect";
import { describe, it } from "vite-plus/test";
import { transaction } from "../contract.ts";
import { definition } from "../definition.ts";
import { Flow } from "../flow.ts";
import { machine } from "../machine.ts";
import {
  Delivery,
  Heard,
  keptOn,
  makeLedger,
  Origin,
  type Owed,
  type OwedId,
  Route,
  rowsOf,
} from "./ledger.ts";
import { makePersistence } from "./persist.ts";
import { admit } from "./admit.ts";
import { workKey } from "./persist.ts";
import { encodeWork } from "./record-work.ts";
import type { Channel } from "./vocabulary.ts";
import { makeTx } from "./tx.ts";
import { Life } from "./life.ts";
import { activation, attempt as attemptOf, incarnation, lane as laneOf } from "./test/ids.ts";
import { Input } from "./input.ts";
import { step } from "./step.ts";
import {
  actorKey,
  byCodeUnits,
  emptyWorld,
  Mail,
  type IncarnationId,
  Place,
  type World,
} from "./world.ts";
import { compiledOf } from "../compiled-of.ts";

// An identity's work record holding the given rows, as the encoder writes it.
const workOf = (
  actor: { readonly machine: string; readonly name: string },
  rows: ReadonlyArray<{
    readonly channel: Channel;
    readonly reason: string;
    readonly value: unknown;
  }>,
) =>
  Option.getOrElse(
    Result.getOrThrow(
      encodeWork(payMachines, {
        actor,
        lanes: [],
        displaced: [],
        rows: rows.map((r, n) => ({
          ...r,
          id: Brand.nominal<OwedId>()(`owed-${n}`),
          origin: Origin.Decided(),
          scope: ROOT,
          actor,
          life: Option.none(),
          operation: "pay",
          attempt: Option.none(),
          attempted: Option.none(),
          lane: Option.none(),
          route: Route.Current(),
          delivery: Delivery.Waiting(),
          input: Option.some({ cents: 1 }),
          refusal: Option.none(),
        })),
        carried: [],
      }),
    ).text,
    () => "",
  );

const actor = { machine: "Test/Ledger", name: "a" };

// RETURN_TYPE: the World, so the incarnation map keeps its declared value type.
const live = (world: World): World => ({
  ...world,
  life: Life.Open(),
  incarnations: new Map([
    [
      actorKey(actor),
      {
        id: incarnation("inc-1"),
        started: 1,
        actor,
        state: "S",
        activations: [activation(7)],
        history: new Map(),
        instances: new Map(),
        issues: [],
        bound: new Map(),
        context: new Map(),
        baselines: [],
        input: {},
        memory: {},
        props: {},
        schedules: new Map(),
        bookmarks: new Map(),
      },
    ],
  ]),
});

// One step's working state over a world, with the ledger's functions and its reports.
const stepOver = (world: World) => {
  const tx = makeTx(new Map(), world, {
    now: 0,
    seed: "0",
    repairSlots: 4,
    admit: makeFreezer(),
    step: () => Option.none(),
  });

  const ledger = makeLedger(tx, makePersistence(tx));

  return { tx, ledger, rows: () => rowsOf(tx.world().owed, actor) };
};

// An unknown ending owed to the identity or to one life, of the Attempt named after its lane unless
// another is named: one Attempt has one unknown row.
const ending = (
  lane: Option.Option<string>,
  life = Option.none<IncarnationId>(),
  attempt = `att-${Option.getOrElse(lane, () => "none")}`,
) => ({
  actor,
  life,
  operation: "ring",
  input: Option.some({}),
  attempt: Option.some(attemptOf(attempt)),
  attempted: Option.none(),
  lane: Option.map(lane, laneOf),
  channel: "unknown" as const,
  reason: "Lost",
  value: undefined,
  route: Route.From({ activation: activation(7) }),
  scope: ROOT,
});

const deliveries = (rows: ReadonlyArray<Owed>) => rows.map((r) => r.delivery._tag);

// WriteLanes I29, I30: the mail's ending references are exactly the Queued and Retrying rows, and
// every Waiting or Kept row waits for a start.
const ledgerFaults = (world: World) => {
  const queued = [...world.owed.values()]
    .flat()
    .filter((r) => Delivery.$is("Queued")(r.delivery) || Delivery.$is("Retrying")(r.delivery))
    .map((r) => r.id)
    .toSorted();

  const refs = [...world.mail.values()]
    .flat()
    .flatMap((m) => (Mail.$is("Ending")(m) ? [m.id] : []))
    .toSorted();

  return refs.join() === queued.join()
    ? []
    : [`refs ${refs.join()} for queued rows ${queued.join()}`];
};

const refused = Heard.Refused({ refusal: { code: "InvalidTurn", slot: Option.some("m") } });

// A persisted machine with one write operation, `pay`, whose owed records the boot may read.
const pay = transaction({
  id: "Test/pay",
  input: { cents: Schema.Number },
  key: [],
  concurrency: "reject",
  services: [],
  commit: () => Effect.void,
});

const Pay = definition({
  id: "Shop/Pay",
  persist: true,
  states: ["OPEN"],
  events: {},
  internalEvents: { Paid: {}, PayUnsure: Flow.uncertain({}) },
  memory: {},
  operations: ({ E }) => ({
    pay: pay.outcomes({ success: E.Paid, failure: {}, unknown: E.PayUnsure }),
  }),
});

const PayMachine = machine(Pay, ({ S }) => ({ default: S.OPEN, on: { Paid: {}, PayUnsure: {} } }));

const payMachines = new Map([[compiledOf(PayMachine).id, compiledOf(PayMachine)]]);

describe("an owed record keeps each row's channel (WriteLanes I39; Codec R5)", () => {
  it("a NotSent row and an unknown row with the same tag come back told apart by channel", () => {
    const actor = { machine: "Shop/Pay", name: "s1" };

    const row = (channel: Channel) => ({
      channel,
      reason: "Cancelled",
      value: { why: "Cancelled" },
    });

    const stored = new Map([[workKey(actor), workOf(actor, [row("notSent"), row("unknown")])]]);

    assert.deepEqual(
      admit(payMachines, stored).rows.map((r) => r.row.channel),
      ["notSent", "unknown"],
    );
  });
});

describe("a boot reads records in key order (Restore R3: the boot sorts by record key)", () => {
  it("records written in any order decode in record-key order", () => {
    const record = (name: string) =>
      [
        `work/Shop/Pay/${name}`,
        workOf({ machine: "Shop/Pay", name }, [
          { channel: "unknown", reason: "Restored", value: undefined },
        ]),
      ] as const;

    const stored = new Map([record("b"), record("a")]);

    assert.deepEqual(
      admit(payMachines, stored).rows.map((r) => r.row.actor.name),
      ["a", "b"],
    );
  });
});

describe("lane-id order (Restore R3: Held heads in lane-id order)", () => {
  it("lane ids order by code units, as record keys do, never by the host's locale", () => {
    const ids = ["Shop/Pay/s1|place|{}", "Shop/Pay/s1|Void|{}", "Shop/Pay/s1|void|{}"];

    assert.deepEqual(ids.toSorted(byCodeUnits), [
      "Shop/Pay/s1|Void|{}",
      "Shop/Pay/s1|place|{}",
      "Shop/Pay/s1|void|{}",
    ]);
  });
});

describe("the owed ledger's five functions (WriteLanes algorithm ledger)", () => {
  it("owe: Queued with one mail reference while its audience can hear, Ended once at its birth", () => {
    const s = stepOver(live(emptyWorld(true)));
    s.ledger.owe(ending(Option.some("L")));

    assert.deepStrictEqual(deliveries(s.rows()), ["Queued"]);
    assert.deepStrictEqual(ledgerFaults(s.tx.world()), []);
    assert.deepStrictEqual(
      s.tx.out().evidence.map((e) => e._tag),
      ["Ended"],
    );
  });

  it("owe: Waiting, reported Parked, when no incarnation can hear; a gone incarnation's row closes as evidence", () => {
    const s = stepOver(emptyWorld(true));
    s.ledger.owe(ending(Option.none()));
    s.ledger.owe(ending(Option.none(), Option.some(incarnation("inc-gone")), "att-gone"));

    assert.deepStrictEqual(deliveries(s.rows()), ["Waiting"]);
    assert.deepStrictEqual(
      s.tx.out().evidence.map((e) => e._tag),
      ["Ended", "Parked", "Ended", "Recorded"],
    );
  });

  it("afterTry: refused once is Retrying behind queued mail, refused again is Kept, each holding its refusal; a Kept row is not tried", () => {
    const s = stepOver(live(emptyWorld(true)));
    const id = s.ledger.owe(ending(Option.some("L")));
    s.tx.clearMail();

    s.ledger.afterTry(id, actor, refused);
    assert.deepStrictEqual(deliveries(s.rows()), ["Retrying"]);
    assert.deepStrictEqual(ledgerFaults(s.tx.world()), []);

    s.ledger.afterTry(id, actor, refused);
    assert.deepStrictEqual(deliveries(s.rows()), ["Kept"]);
    assert.deepStrictEqual(
      s.rows().map((r) => Option.map(r.refusal, (f) => f.code)),
      [Option.some("InvalidTurn")],
    );
    assert.ok(Option.isNone(s.ledger.tried(actor, id)), "a Kept row is not in the mailbox");
  });

  it("afterTry: heard closes Delivered, unmapped closes Recorded, and a closed row is never tried again (WriteLanes I30)", () => {
    const s = stepOver(live(emptyWorld(true)));
    const heard = s.ledger.owe(ending(Option.some("L")));
    const unmapped = s.ledger.owe(ending(Option.some("M")));

    s.ledger.afterTry(heard, actor, Heard.Heard());
    s.ledger.afterTry(unmapped, actor, Heard.Unmapped());
    assert.deepStrictEqual(s.rows(), []);
    assert.ok(Option.isNone(s.ledger.tried(actor, heard)));
    assert.ok(
      s.tx.out().evidence.some((e) => Evidence.$is("Recorded")(e) && e.why === "evidence"),
      "closing an unmapped row records evidence",
    );
  });

  it("two rows refused twice on one lane are two Kept rows; keptOn reads Kept rows only (WriteLanes I31, I33)", () => {
    const s = stepOver(live(emptyWorld(true)));
    const one = s.ledger.owe(ending(Option.some("L"), Option.none(), "att-one"));
    const two = s.ledger.owe(ending(Option.some("L"), Option.none(), "att-two"));

    assert.ok(!keptOn(s.tx.world().owed, actor, laneOf("L")), "Queued rows block no key");

    for (const id of [one, two, one, two]) s.ledger.afterTry(id, actor, refused);

    assert.deepStrictEqual(deliveries(s.rows()), ["Kept", "Kept"], "two Kept rows on one lane");
    assert.ok(keptOn(s.tx.world().owed, actor, laneOf("L")));
    assert.ok(!keptOn(s.tx.world().owed, actor, laneOf("M")));
  });

  // WriteLanes `algorithm` ledger: "suspend ...: Queued and Retrying rows go Waiting, rows with no
  // lane included; Life rows close Recorded"; a Kept row is left for its start.
  it("suspend: Queued and Retrying rows wait, a laneless one included; Kept stays; a Life row closes; forget closes every row", () => {
    const s = stepOver(live(emptyWorld(true)));
    s.ledger.owe(ending(Option.none()));
    const retrying = s.ledger.owe(ending(Option.some("L")));
    const kept = s.ledger.owe(ending(Option.some("M")));
    s.ledger.owe(ending(Option.some("N"), Option.some(incarnation("inc-1"))));
    s.tx.clearMail();
    s.ledger.afterTry(retrying, actor, refused);
    s.tx.clearMail();
    s.ledger.afterTry(kept, actor, refused);
    s.ledger.afterTry(kept, actor, refused);
    // The drain serves each reference once; these direct tries leave the refusal's reference behind.
    s.tx.clearMail();
    s.tx.dropIncarnation(actor);
    assert.deepStrictEqual(deliveries(s.rows()), ["Queued", "Retrying", "Kept", "Queued"]);

    s.ledger.suspend(actor, false);
    assert.deepStrictEqual(
      deliveries(s.rows()),
      ["Waiting", "Waiting", "Kept"],
      "the laneless and the Retrying row wait, the Kept row stays",
    );
    assert.deepStrictEqual(ledgerFaults(s.tx.world()), [], "no reference outlives its row's wait");

    s.ledger.suspend(actor, true);
    assert.deepStrictEqual(s.rows(), []);
  });

  // A refusal moves only a row still in the mailbox: a row its own turn sent to wait stays Waiting.
  it("afterTry: a refusal leaves a row its turn suspended Waiting, never Kept", () => {
    const s = stepOver(live(emptyWorld(true)));
    const id = s.ledger.owe(ending(Option.some("L")));
    s.ledger.afterTry(id, actor, refused);

    // The turn that heard the row's second try ended its identity, which suspended the row.
    s.tx.dropIncarnation(actor);
    s.ledger.suspend(actor, false);
    s.ledger.afterTry(id, actor, refused);

    assert.deepStrictEqual(deliveries(s.rows()), ["Waiting"], "the suspended row stays Waiting");
  });

  it("owe: one unknown per Attempt; a final answer closes its unheard unknown as replaced (Operations R2, I15)", () => {
    const s = stepOver(live(emptyWorld(true)));
    const unknown = ending(Option.some("L"));
    const first = s.ledger.owe(unknown);

    assert.equal(s.ledger.owe(unknown), first, "a second unknown adds nothing");
    s.ledger.owe({ ...unknown, channel: "success", reason: "success" });

    assert.deepStrictEqual(
      s.rows().map((r) => r.channel),
      ["success"],
    );
    assert.ok(s.tx.out().evidence.some((e) => Evidence.$is("Recorded")(e) && e.why === "replaced"));
  });

  it("start: Waiting rows queue and Kept rows take their one try, adopted current from the root (Turn R20)", () => {
    const s = stepOver(emptyWorld(true));
    s.ledger.owe(ending(Option.some("L")));
    s.ledger.restore([
      {
        row: { ...ending(Option.some("M")), kept: true, origin: Origin.ReadBack() },
        derived: false,
      },
    ]);

    for (const incarnation of live(s.tx.world()).incarnations.values())
      s.tx.putIncarnation(incarnation);
    s.tx.setLife(Life.Open());

    s.ledger.start(actor);
    assert.deepStrictEqual(
      deliveries(s.rows()),
      ["Queued", "Retrying"],
      "the Kept row takes its one try",
    );
    assert.ok(s.rows().every((r) => Route.$is("Current")(r.route)));
    assert.deepStrictEqual(ledgerFaults(s.tx.world()), []);
  });

  it("a Runtime that is not open owes Waiting, whatever incarnation lives", () => {
    const s = stepOver({
      ...live(emptyWorld(true)),
      life: Life.Disposing({ awaiting: Option.none() }),
    });

    s.ledger.owe(ending(Option.some("L")));

    assert.deepStrictEqual(deliveries(s.rows()), ["Waiting"]);
  });
});

describe("Flow's restored marker is not a reason (WriteLanes I15)", () => {
  // Whether owing a host unknown ending with this reason to a live, persisted identity marks its
  // owed record: a Queued row moves into no saved delivery, so it should not.
  const marksOwed = (reason: string) => {
    const tx = makeTx(new Map([[actor.machine, compiledOf(PayMachine)]]), live(emptyWorld(true)), {
      now: 0,
      seed: "0",
      repairSlots: 4,
      admit: makeFreezer(),
      step: () => Option.none(),
    });

    makeLedger(tx, makePersistence(tx)).owe({ ...ending(Option.none()), reason });

    return tx.world().marked.has(workKey(actor));
  };

  it("control: a host unknown Lost, queued, marks no owed record", () => {
    assert.equal(marksOwed("Lost"), false);
  });

  // A marker read from the reason text would let a host's own reason spelled Restored pass for
  // Flow's, and write the row as if it outlived its step.
  it("a host unknown whose reason is spelled Restored, queued, marks no owed record", () => {
    assert.equal(marksOwed("Restored"), false);
  });
});

describe("forget lets carried parts go (Actors R21; Records Carried)", () => {
  it("forget lets go of its identity's carried parts and of its records kept unread (Records operations, forget)", () => {
    const shopper = { machine: "Shop/Pay", name: "s1" };
    const garbled = `work/${actorKey(shopper)}`;

    const world = {
      ...emptyWorld(true),
      life: Life.Open(),
      carried: new Map([
        [
          actorKey(shopper),
          [
            {
              place: Place.Contract({ subject: "", contract: "Shop/gone" }),
              json: { '{"lineId":"l1"}': {} },
              why: "Retired" as const,
              held: Option.none(),
            },
          ],
        ],
      ]),
      kept: new Map([
        [
          garbled,
          { fate: Fate.Kept({ why: "Structure", detail: "schema" }), code: "RecordUndecodable" },
        ] as const,
      ]),
    };

    const out = step(payMachines, world, Input.Forget({ actor: shopper }), {
      now: 0,
      seed: "0",
      repairSlots: 4,
      admit: makeFreezer(),
      step: () => Option.none(),
    });

    assert.deepStrictEqual([...out.world.kept.keys()], []);
    assert.deepStrictEqual([...out.world.carried.keys()], []);
    assert.deepStrictEqual(out.evidence.filter(Evidence.$is("HoldForgotten")).length, 2);
  });

  // Expected: one HoldForgotten per hold a part keeps, under the contract that holds it (Actors
  // R21): a subject's lanes counted per contract, a contract's per key, one for a lane, a
  // displaced Attempt or a row (a row names no contract).
  it("forget names each carried hold by its contract, whatever the part's place (Actors R21; Records Carried)", () => {
    const shopper = { machine: "Shop/Pay", name: "s2" };

    const part = (place: Place, json: Schema.Json) => ({
      place,
      json,
      why: "Unread" as const,
      held: Option.none(),
    });

    const world = {
      ...emptyWorld(true),
      life: Life.Open(),
      carried: new Map([
        [
          actorKey(shopper),
          [
            part(Place.Subject({ subject: "gone" }), {
              "Shop/a": { '{"k":1}': {}, '{"k":2}': {} },
              "Shop/b": { '{"k":3}': {} },
            }),
            part(Place.Contract({ subject: "", contract: "Shop/c" }), { '{"k":4}': {} }),
            part(Place.Lane({ subject: "", contract: "Shop/d", keyText: '{"k":5}' }), {}),
            part(Place.Displaced({ subject: "", contract: "Shop/e", keyText: '{"k":6}' }), {}),
            part(Place.Row({ after: 0 }), {}),
          ],
        ],
      ]),
    };

    const out = step(payMachines, world, Input.Forget({ actor: shopper }), {
      now: 0,
      seed: "0",
      repairSlots: 4,
      admit: makeFreezer(),
      step: () => Option.none(),
    });

    assert.deepStrictEqual(
      out.evidence.flatMap((e) => (Evidence.$is("HoldForgotten")(e) ? [e.operation] : [])),
      ["Shop/a", "Shop/a", "Shop/b", "Shop/c", "Shop/d", "Shop/e", ""],
    );
  });
});

describe("a storm counts each Attempt once (Operations R18, I33)", () => {
  it("Operations R18: an Attempt's unknown and then its final failure are one failing ending of the run, not two", () => {
    const s = makeTx(payMachines, live(emptyWorld(true)), {
      now: 0,
      seed: "0",
      repairSlots: 4,
      admit: makeFreezer(),
      step: () => Option.none(),
    });

    const ledger = makeLedger(s, makePersistence(s));
    const payer = { machine: "Shop/Pay", name: "p" };

    const ended = (n: number, channel: Channel, reason: string) => ({
      actor: payer,
      life: Option.none<IncarnationId>(),
      operation: "pay",
      input: Option.some({ cents: 1 }),
      attempt: Option.some(attemptOf(`att-${String(n)}`)),
      attempted: Option.none(),
      lane: Option.none(),
      channel,
      reason,
      value: undefined,
      route: Route.Current(),
      scope: ROOT,
    });

    for (const n of [1, 2, 3, 4, 5]) {
      ledger.owe(ended(n, "unknown", "Lost"));
      ledger.owe(ended(n, "failure", "Declined"));
    }

    assert.deepStrictEqual(s.world().storms.get(actorKey(payer))?.get("pay")?.failures, 5);
    assert.deepStrictEqual(
      s.out().evidence.filter(Evidence.$is("TurnStorm")),
      [],
      "five Attempts are no storm of ten",
    );
  });
});
