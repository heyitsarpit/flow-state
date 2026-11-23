import { Option, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { account } from "../../fixtures/transfers/app.ts";
import { Transfers } from "../../fixtures/transfers/machines/transfers.ts";
import {
  autopayCustomer,
  autopayOver,
  listingAccount,
  listingOver,
  numberedAccount,
  numberedOver,
  NumberedTransfers,
  onDeviceOver,
  onDeviceSwitcher,
  threeOut,
} from "../../fixtures/transfers/stories/releases.ts";
import { switcherRecent, switcherStory } from "../../fixtures/transfers/stories/context.ts";
import { mainCustomer, switcher } from "../../fixtures/transfers/app.ts";
import { remindersUsual } from "../../fixtures/transfers/stories/reminders.ts";
import { bankStory, lostThenReload } from "../../fixtures/transfers/stories/usual.ts";
import { Fake } from "../../src/host/testing/index.ts";
import {
  endedIn,
  formatOf,
  inOpen,
  reports,
  reportsWithReasons,
  stampIn,
} from "../restore/opens.ts";
import { Bank } from "../../fixtures/transfers/server/bank.ts";
import { checked } from "../rules/rules.ts";

// Releases of the bank over one store. Expected results: a memory field the build lacks is
// dropped and reported, one the record lacks starts at its initial, and fields reordered read as
// saved (Records R7, reference table, `memory` row); every envelope carries the stamp of the
// definition that wrote it (R19); a group holding a record of a newer format is kept whole, never
// read or written, its actor running unsaved and a send needing an acknowledgement declining
// StorageRefused (Records R6, Fates Kept(Newer), I4, I11); obligations of a contract the build
// lacks are carried, and forget lets them go with one HoldForgotten each (Records Carried; Actors
// R21).

const CUSTOMER = "actor/Bank/Customer/me";
const ACCOUNT = "actor/Bank/Transfers/acct-1";
const ACCOUNT_WORK = "work/Bank/Transfers/acct-1";

const JsonText = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json));

// A work record's lanes by subject, contract and key text, each lane's JSON as saved.
const WorkText = Schema.fromJsonString(
  Schema.Struct({
    body: Schema.Struct({
      lanes: Schema.Record(
        Schema.String,
        Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Json)),
      ),
    }),
  }),
);

const T1 = '{"transferId":"t1"}';

// A record as the writer left it, its format one past the one it was written in: what a newer
// build leaves for this one.
const newerOf = (text: string) => {
  const json = Schema.decodeUnknownSync(JsonText)(text);

  return Schema.encodeSync(JsonText)({
    ...json,
    format: formatOf(text) + 1,
  });
};

describe("an upgrade to the release with autopay (Records R7, reference table; Schedules R14)", () => {
  // A Story's clock starts at 0, and saved deadlines are Runtime Clock times: water is due at day 2.
  const upgraded = async () => {
    const first = checked(await remindersUsual.run());
    const stored = first.checkpoints["power reminded"].records.stored;

    const run = checked(
      await autopayOver("transfers/release-autopay", stored)
        .ensure(autopayCustomer)
        .checkpoint("restored")
        .advance("2 days")
        .checkpoint("water reminded")
        .run(),
    );

    return { first, run };
  };

  it("Records R7, reference table (memory): reordered fields read as saved, the renamed field is dropped and reported, and the added ones start at their initials", async () => {
    const { run } = await upgraded();

    expect(run.checkpoints.restored.read(autopayCustomer)?.memory).toEqual({
      bills: [
        { payee: "power", due: "1970-01-02" },
        { payee: "water", due: "1970-01-03" },
      ],
      account: "",
      lastReminded: {},
      snoozed: false,
      autopay: false,
    });
    expect(
      reportsWithReasons(run, 2)
        .filter((r) => r.code === "FieldDropped" && r.record === CUSTOMER)
        .map((r) => r.reason.includes("reminded")),
    ).toEqual([true]);
  });

  it("Schedules R14, Records R2: the water reminder saved by the first release fires at its date under the second, and power, already reminded, is not reminded again", async () => {
    const { run } = await upgraded();

    expect(run.checkpoints["water reminded"].read(autopayCustomer)?.memory.lastReminded).toEqual({
      water: 2 * 86_400_000,
    });
  });

  it("Records R19, I13: the second release rewrites the customer it read under its own stamp, which differs from the first's", async () => {
    const { first, run } = await upgraded();
    const firstStamp = stampIn(first.checkpoints["power reminded"].records.stored, CUSTOMER);
    const secondStamp = stampIn(run.checkpoints.restored.records.stored, CUSTOMER);

    expect(Option.isSome(firstStamp)).toBe(true);
    expect(Option.isSome(secondStamp)).toBe(true);
    expect(secondStamp).not.toEqual(firstStamp);
  });
});

describe("a store a newer build wrote (Records R6, Fates Kept(Newer), I4, I11)", () => {
  // The account's records as a lost transfer left them, the work record's format one past this
  // build's; the account sends again and the tab reloads.
  const newer = async () => {
    const first = checked(await lostThenReload.run());
    const written = first.checkpoints.sending.records.stored;

    const stored = new Map(
      [...written].map(([key, text]) => [key, key === ACCOUNT_WORK ? newerOf(text) : text]),
    );

    const run = checked(
      await bankStory("transfers/newer-record")
        .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
        .reload()
        .ensure(account)
        .send(account, Transfers.E.Send({ transferId: "t2", cents: 100 }))
        .checkpoint("sent")
        .reload()
        .checkpoint("again")
        .run(),
    );

    return { stored, run };
  };

  it("Records I4, R1: the newer group's records keep their bytes across two boots and a send, so nothing the newer build owes is lost", async () => {
    const { stored, run } = await newer();

    expect(run.checkpoints.again.records.stored.get(ACCOUNT)).toBe(stored.get(ACCOUNT));
    expect(run.checkpoints.again.records.stored.get(ACCOUNT_WORK)).toBe(stored.get(ACCOUNT_WORK));
  });

  it("Records Fates Kept(Newer): nothing the newer record owes is heard, and a send that needs its acknowledgement declines StorageRefused", async () => {
    const { run } = await newer();

    expect(endedIn(run, 2)).toEqual(["notSent StorageRefused -"]);
    expect(endedIn(run, 3)).toEqual([]);
  });

  it("Records I4, I11, Fates Kept(Newer): a plain dispose and a fresh ensure of the kept account leave its newer position's bytes, so the group is never split from its newer work record", async () => {
    const first = checked(await lostThenReload.run());
    const written = first.checkpoints.sending.records.stored;

    const stored = new Map(
      [...written].map(([key, text]) => [key, key === ACCOUNT_WORK ? newerOf(text) : text]),
    );

    const run = checked(
      await bankStory("transfers/newer-record-disposed")
        .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
        .reload()
        .ensure(account)
        .dispose(account)
        .ensure(account)
        .send(account, Transfers.E.Send({ transferId: "t2", cents: 100 }))
        .reload()
        .checkpoint("again")
        .run(),
    );

    expect(run.checkpoints.again.records.stored.get(ACCOUNT)).toBe(stored.get(ACCOUNT));
    expect(run.checkpoints.again.records.stored.get(ACCOUNT_WORK)).toBe(stored.get(ACCOUNT_WORK));
  });

  it("Records S10, Fates Kept(Newer): before any ensure the kept account reads under its boot report's code, RecordKept, kept byte for byte, and a send to it drops RecordKept", async () => {
    const first = checked(await lostThenReload.run());
    const written = first.checkpoints.sending.records.stored;

    const stored = new Map(
      [...written].map(([key, text]) => [key, key === ACCOUNT_WORK ? newerOf(text) : text]),
    );

    const run = checked(
      await bankStory("transfers/newer-record-read")
        .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
        .reload()
        .checkpoint("booted")
        .send(account, Transfers.E.Send({ transferId: "t2", cents: 100 }))
        .run(),
    );

    const issue = run.checkpoints.booted.read(account)?.issues[0];

    expect(run.checkpoints.booted.read(account)?.lifecycle).toBe("quarantined");
    expect(issue?.code).toBe("RecordKept");
    expect(issue?.help.includes("kept byte for byte")).toBe(true);
    expect(run.evidence.flatMap((e) => (e._tag === "SendTargetAbsent" ? [e.reason] : []))).toEqual([
      "RecordKept",
    ]);
  });

  it("Records Fates Kept(Newer), exits (forget): forgetting the kept account removes both keys of its group, and every other key keeps its bytes", async () => {
    const first = checked(await lostThenReload.run());
    const customer = checked(await remindersUsual.run());

    const written = new Map([
      ...customer.checkpoints["power reminded"].records.stored,
      ...first.checkpoints.sending.records.stored,
    ]);

    const stored = new Map(
      [...written].map(([key, text]) => [key, key === ACCOUNT_WORK ? newerOf(text) : text]),
    );

    const run = checked(
      await bankStory("transfers/newer-record-forgotten")
        .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
        .reload()
        .ensure(account)
        .dispose(account, { how: "forget" })
        .reload()
        .checkpoint("again")
        .run(),
    );

    const after = run.checkpoints.again.records.stored;
    const others = [...stored].filter(([key]) => key !== ACCOUNT && key !== ACCOUNT_WORK);

    expect(after.has(ACCOUNT)).toBe(false);
    expect(after.has(ACCOUNT_WORK)).toBe(false);
    expect(others.length).toBeGreaterThan(0);
    expect(others.filter(([key, text]) => after.get(key) !== text)).toEqual([]);
  });

  it("Records Fates Kept(Newer), I11: both keys of the group are reported RecordKept, the position held with the work record though it is of this format", async () => {
    const { run } = await newer();

    expect(
      reports(run, 2).filter((r) => r.endsWith(` ${ACCOUNT}`) || r.endsWith(` ${ACCOUNT_WORK}`)),
    ).toEqual([`RecordKept ${ACCOUNT}`, `RecordKept ${ACCOUNT_WORK}`]);
  });
});

describe("holds of a contract the release no longer has, forgotten and reloaded (Records Carried; Actors R21; fixtures.md L4)", () => {
  const forgotten = async () => {
    const first = checked(await threeOut.run());

    return checked(
      await listingOver("transfers/forgotten-retired-holds", first.checkpoints.out.records.stored)
        .checkpoint("booted")
        .ensure(listingAccount)
        .dispose(listingAccount, { how: "forget" })
        .checkpoint("forgotten")
        .reload()
        .reload()
        .reload()
        .checkpoint("reloaded")
        .run(),
    );
  };

  it("Records Carried, Actors R21: three held transfers are carried unheard, forget lets them go, and three later boots report and keep nothing of the account", async () => {
    const run = await forgotten();

    expect(reports(run, 2)).toContain(`ObligationCarried ${ACCOUNT_WORK}`);
    expect(endedIn(run, 2)).toEqual([]);
    expect([3, 4, 5].flatMap((open) => reports(run, open))).toEqual([]);
    expect(
      [...run.checkpoints.reloaded.records.stored.keys()].filter((k) => k.endsWith("/acct-1")),
    ).toEqual([]);
  });

  it("Actors R21: forget drops each of the three holds with its own HoldForgotten, not one for the contract that carried them", async () => {
    const run = await forgotten();

    expect(inOpen(run, 2).filter((e) => e._tag === "HoldForgotten")).toHaveLength(3);
  });
});

describe("a release that keeps no account history (Records R8, Fates Kept(NotPersisted))", () => {
  const SWITCHER = "actor/Bank/AccountSwitcher/switcher";

  const onDevice = async () => {
    const first = checked(await switcherRecent.run());
    const stored = first.checkpoints.chosen.records.stored;

    const run = checked(
      await onDeviceOver("transfers/release-on-device", stored)
        .ensure(mainCustomer)
        .ensure(onDeviceSwitcher)
        .checkpoint("booted")
        .reload()
        .checkpoint("again")
        .run(),
    );

    return { stored, run };
  };

  it("Records R8: the switcher, no longer saved, starts with no history: its saved list is not read", async () => {
    const { run } = await onDevice();

    expect(run.checkpoints.booted.read(onDeviceSwitcher)?.memory.recent).toEqual([]);
  });

  it("Records R8, I4: the saved switcher record keeps its bytes across two boots and is reported RecordNotPersisted at each", async () => {
    const { stored, run } = await onDevice();

    expect(stored.get(SWITCHER)).toEqual(expect.any(String));
    expect(run.checkpoints.again.records.stored.get(SWITCHER)).toBe(stored.get(SWITCHER));

    for (const open of [2, 3])
      expect(reports(run, open).filter((r) => r.endsWith(` ${SWITCHER}`))).toEqual([
        `RecordNotPersisted ${SWITCHER}`,
      ]);
  });

  it("Records Fates Kept(NotPersisted), exits: a release that saves the switcher again reads the history the first saved", async () => {
    const { run } = await onDevice();

    const back = checked(
      await switcherStory("transfers/release-history-back")
        .world(
          ...[...run.checkpoints.again.records.stored].map(([key, text]) =>
            Fake.storage.put(key, text),
          ),
        )
        .reload({ reattach: false })
        .ensure(mainCustomer)
        .ensure(switcher)
        .checkpoint("restored")
        .run(),
    );

    expect(back.checkpoints.restored.read(switcher)?.memory.recent).toEqual([
      "joint-1",
      "acct-2",
      "acct-1",
    ]);
  });
});

describe("a release that names transfers by number (Records reference table, lanes key text; Carried; I4, I16)", () => {
  const numbered = async () => {
    const first = checked(await lostThenReload.run());
    const stored = first.checkpoints.sending.records.stored;

    const run = checked(
      await numberedOver("transfers/release-numbered", stored)
        .ensure(numberedAccount)
        .checkpoint("booted")
        .reload()
        .checkpoint("again")
        .run(),
    );

    return { stored, run };
  };

  it("Records Carried, I16: the transfer saved under its text id is carried unheard and reported at each boot", async () => {
    const { run } = await numbered();

    expect(reports(run, 2)).toContain(`ObligationCarried ${ACCOUNT_WORK}`);
    expect(reports(run, 3)).toContain(`ObligationCarried ${ACCOUNT_WORK}`);
    expect([...endedIn(run, 2), ...endedIn(run, 3)]).toEqual([]);
  });

  it("Records Identity, Carried: transfer 7 is sent and lands while t1, saved under its text id, stays carried and reported ObligationCarried", async () => {
    const first = checked(await lostThenReload.run());

    const run = checked(
      await numberedOver(
        "transfers/release-numbered-send",
        first.checkpoints.sending.records.stored,
      )
        .ensure(numberedAccount)
        .send(numberedAccount, NumberedTransfers.E.Send({ transferId: 7, cents: 300 }))
        .checkpoint("sent")
        .run(),
    );

    expect(run.checkpoints.sent.read(Bank.transfer)).toHaveLength(1);
    expect(run.checkpoints.sent.read(numberedAccount)?.memory.notice.startsWith("sent ")).toBe(
      true,
    );
    expect(reports(run, 2)).toContain(`ObligationCarried ${ACCOUNT_WORK}`);
    expect(endedIn(run, 2).filter((e) => e.startsWith("success"))).toHaveLength(1);
  });

  it("Records Identity, Carried, I4: a reload while transfer 7 is out hears 7 unknown Restored, and t1's carried lane keeps its saved JSON and is reported ObligationCarried again", async () => {
    const first = checked(await lostThenReload.run());
    const stored = first.checkpoints.sending.records.stored;

    const run = checked(
      await numberedOver("transfers/release-numbered-out", stored)
        .ensure(numberedAccount)
        .world(Bank.transfer.hold({ at: "response" }))
        .send(numberedAccount, NumberedTransfers.E.Send({ transferId: 7, cents: 300 }))
        .checkpoint("out")
        .reload()
        .checkpoint("again")
        .run(),
    );

    const t1Of = (records: ReadonlyMap<string, string>) =>
      Option.flatMap(Option.fromUndefinedOr(records.get(ACCOUNT_WORK)), (text) =>
        Option.fromUndefinedOr(
          Schema.decodeUnknownSync(WorkText)(text).body.lanes[""]?.["Bank/transfer"]?.[T1],
        ),
      );

    expect(Option.isSome(t1Of(stored))).toBe(true);
    expect(t1Of(run.checkpoints.again.records.stored)).toEqual(t1Of(stored));
    expect(reports(run, 3)).toContain(`ObligationCarried ${ACCOUNT_WORK}`);
    expect(endedIn(run, 3).filter((e) => e.startsWith("unknown Restored"))).toHaveLength(1);
  });

  it("Records I4: the carried transfer's record keeps its bytes across both boots", async () => {
    const { stored, run } = await numbered();

    expect(run.checkpoints.again.records.stored.get(ACCOUNT_WORK)).toBe(stored.get(ACCOUNT_WORK));
  });
});

describe("a kept group with keys missing or of an earlier format (Records Fates Kept, Stage 1 rows 4 and 5, R8)", () => {
  // Expected results: a group with any key of a newer format is kept whole, so no key of it is
  // written, the absent one included; a work side that fails stage 1 is kept whether it is a work
  // record or format 5 lane records; a machine declared `persist: false` keeps every key unread
  // and reports it RecordNotPersisted, whatever its text (Records Fates, Stage 1, R8).
  const T1_LANE = `lane/Bank/Transfers/acct-1|transfer|${T1}`;

  const over = (id: string, stored: ReadonlyMap<string, string>) =>
    bankStory(id)
      .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
      .reload()
      .ensure(account)
      .send(account, Transfers.E.Send({ transferId: "t2", cents: 100 }))
      .reload()
      .checkpoint("again");

  it("Records Fates Kept(Newer), Stage 1 row 4: a newer work record with no position keeps the identity unsaved: no position is written, and the send declines StorageRefused", async () => {
    const first = checked(await lostThenReload.run());
    const work = first.checkpoints.sending.records.stored.get(ACCOUNT_WORK) ?? "";

    const run = checked(
      await over("transfers/newer-work-alone", new Map([[ACCOUNT_WORK, newerOf(work)]])).run(),
    );

    expect(run.checkpoints.again.records.stored.has(ACCOUNT)).toBe(false);
    expect(run.checkpoints.again.records.stored.get(ACCOUNT_WORK)).toBe(newerOf(work));
    expect(endedIn(run, 2)).toEqual(["notSent StorageRefused -"]);
  });

  it("Records Fates Kept(Newer), dispose: a newer position alone keeps its bytes across a plain dispose and a fresh ensure that saves", async () => {
    const first = checked(await lostThenReload.run());
    const position = newerOf(first.checkpoints.sending.records.stored.get(ACCOUNT) ?? "");

    const run = checked(
      await bankStory("transfers/newer-position-disposed")
        .world(Fake.storage.put(ACCOUNT, position))
        .reload()
        .ensure(account)
        .dispose(account)
        .ensure(account)
        .send(account, Transfers.E.Send({ transferId: "t2", cents: 100 }))
        .reload()
        .checkpoint("again")
        .run(),
    );

    expect(run.checkpoints.again.records.stored.get(ACCOUNT)).toBe(position);
    expect(reports(run, 3)).toEqual([`RecordKept ${ACCOUNT}`]);
  });

  it("Records Fates Kept(Structure), Stage 1 row 5: a format 5 lane record that fails stage 1 keeps the work side: the send declines StorageRefused and no work record is written", async () => {
    const run = checked(
      await over("transfers/legacy-lane-kept", new Map([[T1_LANE, '{"format":5}']])).run(),
    );

    expect(run.checkpoints.again.records.stored.has(ACCOUNT_WORK)).toBe(false);
    expect(run.checkpoints.again.records.stored.get(T1_LANE)).toBe('{"format":5}');
    expect(endedIn(run, 2)).toEqual(["notSent StorageRefused -"]);
  });

  it("Records R8, Fates Kept(NotPersisted): a switcher record no build could read is still kept unread as not persisted, never reset", async () => {
    const SWITCHER = "actor/Bank/AccountSwitcher/switcher";

    const run = checked(
      await onDeviceOver("transfers/release-on-device-garbled", new Map([[SWITCHER, "garbled"]]))
        .ensure(mainCustomer)
        .ensure(onDeviceSwitcher)
        .reload()
        .checkpoint("again")
        .run(),
    );

    expect(reports(run, 2)).toEqual([`RecordNotPersisted ${SWITCHER}`]);
    expect(run.checkpoints.again.records.stored.get(SWITCHER)).toBe("garbled");
  });
});
