import { RuntimeDefaults } from "../../src/index.ts";
import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import {
  Cancel,
  CancelMachine,
  Latest,
  LatestMachine,
  Serialize,
  SerializeMachine,
} from "../../fixtures/lanes/machines/clients.ts";
import {
  cancelClient,
  lanesSetup,
  latestClient,
  serializeClient,
} from "../../fixtures/lanes/app.ts";
import { GitFakeSteadfast } from "../../fixtures/lanes/server/layer.ts";
import { lanesStory } from "../../fixtures/lanes/stories/usual.ts";
import { Git } from "../../fixtures/services/git/server/git.ts";
import { Fake, type Cut, Story } from "../../src/host/testing/index.ts";
import { endings, laneFacts, type Records } from "../checkout.ts";
import { played } from "../rules/played.ts";
import { runRules } from "../../fixtures/rules.ts";
import { Evidence } from "../../src/host/internals.ts";

type Phase =
  | "Idle"
  | "Acknowledging"
  | "Unsent"
  | "Withdrawing"
  | "Recapturing"
  | "Resending"
  | "OnWire"
  | "Cancelling"
  | "Held";

type Policy = "latest" | "serialize" | "cancel";

type Row = {
  readonly ensure: (s: Story) => Story;
  readonly send: (s: Story, tag: Tag) => Story;
  readonly rowOf: (cut: Cut) => Option.Option<{
    readonly pending: boolean;
    // oxlint-disable-next-line lint-bomb/no-optional-domain-properties -- cancel policy rows omit `waiting`
    readonly waiting?: boolean;
  }>;
};

const FLOW = { repo: "flow" };

type Tag = (typeof Serialize.Event.Type)["_tag"];

// Each policy's row calls its own client, so one client's event is never sent to another.
const lanes = {
  latest: {
    ensure: (s: Story) => s.ensure(latestClient),
    send: (s: Story, tag: Tag) => s.send(latestClient, Latest.E[tag](FLOW)),
    rowOf: (cut: Cut) =>
      Option.flatMap(Option.fromNullishOr(cut.read(latestClient)), (snapshot) =>
        LatestMachine.definition.O.sync.get(snapshot.operations, FLOW),
      ),
  },
  serialize: {
    ensure: (s: Story) => s.ensure(serializeClient),
    send: (s: Story, tag: Tag) => s.send(serializeClient, Serialize.E[tag](FLOW)),
    rowOf: (cut: Cut) =>
      Option.flatMap(Option.fromNullishOr(cut.read(serializeClient)), (snapshot) =>
        SerializeMachine.definition.O.sync.get(snapshot.operations, FLOW),
      ),
  },
  cancel: {
    ensure: (s: Story) => s.ensure(cancelClient),
    send: (s: Story, tag: Tag) => s.send(cancelClient, Cancel.E[tag](FLOW)),
    rowOf: (cut: Cut) =>
      Option.flatMap(Option.fromNullishOr(cut.read(cancelClient)), (snapshot) =>
        CancelMachine.definition.O.sync.get(snapshot.operations, FLOW),
      ),
  },
} satisfies Record<Policy, Row>;

const latestCommit = Latest.E.Commit(FLOW);
const serializeCommit = Serialize.E.Commit(FLOW);
const cancelCommit = Cancel.E.Commit(FLOW);

// The lane's row for the flow repository at a cut, undefined when it has no lane.
const rowAt = (cut: Cut, policy: Policy) => Option.getOrUndefined(lanes[policy].rowOf(cut));

const FLOW_REASONS = new Set(["Cancelled", "Restored"]);

// Endings as the rule states them: an unknown the server's lost answer gave is `unknown`, every
// other ending its channel and reason.
const seen = (records: Records) =>
  endings(records, "sync").map((e) =>
    e.channel === "unknown" && !FLOW_REASONS.has(e.reason) ? "unknown" : `${e.channel} ${e.reason}`,
  );

// A Story that leaves the client's head in a phase, has one turn's commit meet it, checkpoints
// "met", then lets every held store write and call go and checkpoints "after".
const meeting = (policy: Policy, phase: Phase) => {
  const lane = lanes[policy];
  const story = lane.ensure(lanesStory(`lane-cells/${policy}-${phase}`));
  const send = lane.send;

  const reached: Record<Phase, () => Story> = {
    Idle: () => send(story, "Commit"),
    Acknowledging: () => send(send(story.world(Fake.storage.hold()), "Commit"), "Commit"),
    Unsent: () => send(story.world(Git.sync.hold()), "Twice"),
    Withdrawing: () =>
      send(send(send(story.world(Fake.storage.hold()), "Commit"), "Cancel"), "Commit"),
    Recapturing: () =>
      send(
        send(send(story.world(Git.sync.drop()), "Commit").world(Fake.storage.hold()), "Retry"),
        "Commit",
      ),
    Resending: () =>
      send(send(story.world(Git.sync.drop()), "Commit").world(Git.sync.hold()), "RetryCommit"),
    OnWire: () => send(send(story.world(Git.sync.hold()), "Commit"), "Commit"),
    Cancelling: () => send(send(story.world(Git.sync.hold()), "Commit"), "CancelCommit"),
    Held: () => send(send(story.world(Git.sync.drop()), "Commit"), "Commit"),
  };

  const met = reached[phase]().checkpoint("met");
  const storage = ["Acknowledging", "Withdrawing", "Recapturing"].includes(phase);
  const wire = ["Unsent", "Resending", "OnWire", "Cancelling"].includes(phase);
  const freed = storage ? met.world(Fake.storage.release()) : met;

  return (wire ? freed.world(Git.sync.release()) : freed).advance("1 second").checkpoint("after");
};

// An ending as `seen` writes it: `unknown`, or its channel and reason.
type Code = "unknown" | "success success" | "notSent Cancelled" | "unknown Cancelled";

type Expected = {
  readonly waiting: boolean;
  readonly endings: ReadonlyArray<Code>;
  readonly superseded: number;
  readonly released: number;
};

const cell = (waiting: boolean, ended: ReadonlyArray<Code>, superseded = 0, released = 0) =>
  ({ waiting, endings: ended, superseded, released }) satisfies Expected;

const OK: Code = "success success";

// Each cell written from WriteLanes `algorithm` (commit under latest, serialize and cancel),
// R7, R8 (promotion) and R14, with Reads R14's `waiting`, before the code was run.
const expected: Record<Policy, Record<Phase, Expected>> = {
  // latest: Idle mints; Acknowledging and Unsent supersede the head and the commit is sent;
  // elsewhere the commit waits and is promoted when the head resolves; an unknown never promotes.
  latest: {
    Idle: cell(false, [OK]),
    Acknowledging: cell(false, [OK], 1),
    Unsent: cell(false, [OK], 1),
    Withdrawing: cell(true, ["notSent Cancelled", OK]),
    Recapturing: cell(true, ["unknown", OK, OK]),
    Resending: cell(true, ["unknown", OK, OK]),
    OnWire: cell(true, [OK, OK]),
    Cancelling: cell(true, ["unknown Cancelled"]),
    Held: cell(true, ["unknown"]),
  },
  // serialize: Idle mints; every other phase appends the commit to W, sent in order.
  serialize: {
    Idle: cell(false, [OK]),
    Acknowledging: cell(true, [OK, OK]),
    Unsent: cell(true, [OK, OK]),
    Withdrawing: cell(true, ["notSent Cancelled", OK]),
    Recapturing: cell(true, ["unknown", OK, OK]),
    Resending: cell(true, ["unknown", OK, OK]),
    OnWire: cell(true, [OK, OK]),
    Cancelling: cell(true, ["unknown Cancelled"]),
    Held: cell(true, ["unknown"]),
  },
  // cancel: the commit always becomes the head; a never-sent head is Superseded, a sent one
  // Released, one on the wire is interrupted with its ending evidence, and one a cancel was
  // pending on keeps its ending owed.
  cancel: {
    Idle: cell(false, [OK]),
    Acknowledging: cell(false, [OK], 1),
    Unsent: cell(false, [OK], 1),
    Withdrawing: cell(false, ["notSent Cancelled", OK]),
    Recapturing: cell(false, ["unknown", OK], 0, 1),
    Resending: cell(false, ["unknown", OK], 0, 1),
    OnWire: cell(false, ["unknown Cancelled", OK]),
    Cancelling: cell(false, ["unknown Cancelled", OK]),
    Held: cell(false, ["unknown", OK], 0, 1),
  },
};

const phases: ReadonlyArray<Phase> = [
  "Idle",
  "Acknowledging",
  "Unsent",
  "Withdrawing",
  "Recapturing",
  "Resending",
  "OnWire",
  "Cancelling",
  "Held",
];

describe("a commit meets each phase under each policy (WriteLanes R7, R8, algorithm; Reads R14)", () => {
  for (const policy of ["latest", "serialize", "cancel"] as const)
    for (const phase of phases)
      it(`${policy}: a commit on ${phase}`, async () => {
        const run = await played(meeting(policy, phase));
        const want = expected[policy][phase];

        const row = rowAt(run.checkpoints.met, policy);

        expect(row !== undefined && "waiting" in row ? row.waiting : false).toBe(want.waiting);
        expect(seen(run.evidence)).toEqual(want.endings);
        expect(laneFacts(run.evidence, "Superseded")).toBe(want.superseded);
        expect(laneFacts(run.evidence, "Released")).toBe(want.released);
      });
});

const delivered = (records: Records) =>
  records.filter((e) => Evidence.$is("Delivered")(e) && e.operation === "sync").length;

it("cancel: an interrupted Attempt with no cancel pending on it is recorded, never delivered; one a cancel was pending on is delivered (WriteLanes R7, R10, I15)", async () => {
  const onWire = await played(meeting("cancel", "OnWire"));
  const cancelling = await played(meeting("cancel", "Cancelling"));

  expect(delivered(onWire.evidence)).toBe(1);
  expect(delivered(cancelling.evidence)).toBe(2);
});

it("latest: a commit that queues behind a queued commit ends it Superseded, so one waits (WriteLanes R7, I8)", async () => {
  const run = await played(
    lanesStory("lane-cells/latest-twice-queued")
      .ensure(latestClient)
      .world(Git.sync.hold())
      .send(latestClient, latestCommit)
      .send(latestClient, latestCommit)
      .send(latestClient, latestCommit)
      .checkpoint("met")
      .world(Git.sync.release())
      .advance("1 second")
      .checkpoint("after"),
  );

  expect(laneFacts(run.evidence, "Superseded")).toBe(1);
  expect(seen(run.evidence)).toEqual([OK, OK]);
  expect(run.checkpoints.after.read(Git.sync)).toHaveLength(2);
});

// A reload hears the lane's queued commits NotSent Restored, then its head's unknown Restored
// (Restore R3; Operations O3; Persistence O4). Under cancel the displaced head's interrupted call
// ends before the reload, unknown Cancelled, and the new head is answered: every admitted commit
// ends exactly once (WriteLanes R10).
for (const [policy, sends, want] of [
  [
    "serialize",
    ["Commit", "Commit", "Commit"],
    ["notSent Restored", "notSent Restored", "unknown Restored"],
  ],
  ["latest", ["Commit", "Commit"], ["notSent Restored", "unknown Restored"]],
  ["cancel", ["Commit", "CancelCommit"], ["unknown Cancelled", OK]],
] as const)
  it(`${policy}: a reload with commits waiting ends each one Restored, once (Restore R3; WriteLanes R10)`, async () => {
    const lane = lanes[policy];

    const sent = sends.reduce<Story>(
      (s, tag) => lane.send(s, tag),
      lane.ensure(lanesStory(`lane-cells/${policy}-reload`)).world(Git.sync.hold()),
    );

    const run = await played(lane.ensure(sent.reload()).advance("1 second").checkpoint("after"));

    expect(seen(run.evidence)).toEqual(want);
  });

// A displaced Attempt whose call outlives its lane keeps a lane record with no head, so a reload
// hears its unknown Restored (Restore R3; WriteAhead I17). Over a network that will not interrupt
// the sync, the new head answers and ends the lane while the displaced call is still out.
it("under cancel a displaced Attempt whose lane ended first is heard unknown Restored after a reload (WriteLanes R10; Restore R3)", async () => {
  const run = await played(
    Story.app(lanesSetup, {
      id: "lane-cells/cancel-displaced-outlives-lane",
      fixtures: [GitFakeSteadfast],
      runRules,
    })
      .ensure(cancelClient)
      .world(Git.sync.hold())
      .send(cancelClient, cancelCommit)
      .send(cancelClient, Cancel.E.CancelCommit(FLOW))
      .reload()
      .ensure(cancelClient)
      .advance("1 second")
      .checkpoint("after"),
  );

  expect(seen(run.evidence)).toEqual([OK, "unknown Restored"]);
});

it("serialize: queued commits end NotSent Disposed when the Runtime's disposal starts, and none is promoted (WriteLanes algorithm, disposal)", async () => {
  const run = await played(
    lanesStory("lane-cells/serialize-disposed")
      .ensure(serializeClient)
      .world(Git.sync.hold())
      .send(serializeClient, serializeCommit)
      .send(serializeClient, serializeCommit)
      .send(serializeClient, serializeCommit)
      .disposeRuntime()
      .advance(RuntimeDefaults.disposalBound)
      .checkpoint("after"),
  );

  const all = seen(run.evidence);

  expect(all.filter((e) => e === "notSent Disposed")).toHaveLength(2);
  expect(run.checkpoints.after.read(Git.sync)).toHaveLength(1);
});

it("serialize: a cancel of a Held head releases it and promotes the queued commit, whose row stops waiting (WriteLanes R8, R14; Reads R14)", async () => {
  const run = await played(
    lanesStory("lane-cells/serialize-release-promotes")
      .ensure(serializeClient)
      .world(Git.sync.drop())
      .send(serializeClient, serializeCommit)
      .send(serializeClient, serializeCommit)
      .checkpoint("held")
      .send(serializeClient, Serialize.E.Cancel(FLOW))
      .advance("1 second")
      .checkpoint("after"),
  );

  expect(rowAt(run.checkpoints.held, "serialize")).toMatchObject({
    uncertain: true,
    waiting: true,
  });
  expect(seen(run.evidence)).toEqual(["unknown", OK]);
  expect(laneFacts(run.evidence, "Released")).toBe(1);
  expect(rowAt(run.checkpoints.after, "serialize")).toBeUndefined();
});
