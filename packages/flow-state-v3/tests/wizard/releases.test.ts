import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { booking, picker, wizardGrownSetup } from "../../fixtures/wizard/app.ts";
import { SlotPicker } from "../../fixtures/wizard/machines/slot-picker.ts";
import { BookingFake } from "../../fixtures/wizard/server/layer.ts";
import {
  confirmingBooking,
  confirmingInUse,
  confirmingOver,
  savedPicker,
  wizardConfirmingSetup,
} from "../../fixtures/wizard/stories/releases.ts";
import { slotsUsual } from "../../fixtures/wizard/stories/slots.ts";
import { Fake, Story } from "../../src/host/testing/index.ts";
import { heard, reports, stampIn } from "../restore/opens.ts";
import { checked } from "../rules/rules.ts";

// Two releases of the wizard over one store. Expected results: a record of a machine now declared
// `persist: false` is neither read nor written, kept and reported RecordNotPersisted, and a build
// that persists the machine again reads it (Records R8, Fates Kept(NotPersisted)); a position
// naming a state the build lacks resets, reported RecordShapeChanged when its stamp is another
// release's (Records R7, Fates Reset, The definition fingerprint (a)); every envelope carries the
// stamp of the definition that wrote it, which never admits (R19).

const PICKER = "actor/Wizard/SlotPicker/picker";
const PICKER_WORK = "work/Wizard/SlotPicker/picker";
const BOOKING = "actor/Wizard/Booking/inspection";

// The first release over the store the second left: the booking and picker ensured, the picker
// used while it runs unsaved.
const rolledBack = (stored: ReadonlyMap<string, string>) =>
  Story.app(wizardGrownSetup, { id: "wizard/rolled-back", fixtures: [BookingFake] })
    .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
    .reload({ reattach: false })
    .ensure(booking)
    .ensure(picker)
    .checkpoint("booted")
    .send(picker, SlotPicker.E.Postcode({ text: "SW1A 1AA" }))
    .checkpoint("used")
    .run()
    .then(checked);

describe("a rollback to the release that does not save the picker (Records R8, R13; Fates Kept(NotPersisted))", () => {
  it("Records R8: the first release reads none of the picker records the second left: the picker starts fresh and hears nothing its hold owes", async () => {
    const second = checked(await confirmingInUse.run());
    const run = await rolledBack(second.checkpoints.holding.records.stored);

    expect(run.checkpoints.booted.read(picker)?.state).toBe("POSTCODE");
    expect(heard(run, 2, "holdSlot")).toEqual([]);
  });

  it("Records R8, I4: the first release writes and removes none of the picker records, though the picker runs, and reports each RecordNotPersisted", async () => {
    const second = checked(await confirmingInUse.run());
    const stored = second.checkpoints.holding.records.stored;
    const run = await rolledBack(stored);

    expect(
      reports(run, 2).filter((r) => r.endsWith(` ${PICKER}`) || r.endsWith(` ${PICKER_WORK}`)),
    ).toEqual([`RecordNotPersisted ${PICKER}`, `RecordNotPersisted ${PICKER_WORK}`]);
    expect(run.checkpoints.used.records.stored.get(PICKER)).toBe(stored.get(PICKER));
    expect(run.checkpoints.used.records.stored.get(PICKER_WORK)).toBe(stored.get(PICKER_WORK));
  });

  it("Records Fates Kept(NotPersisted), forget: forgetting the picker under the first release removes the records it kept", async () => {
    const second = checked(await confirmingInUse.run());

    const run = checked(
      await Story.app(wizardGrownSetup, {
        id: "wizard/rolled-back-forgot",
        fixtures: [BookingFake],
      })
        .world(
          ...[...second.checkpoints.holding.records.stored].map(([key, text]) =>
            Fake.storage.put(key, text),
          ),
        )
        .reload({ reattach: false })
        .ensure(picker)
        .dispose(picker, { how: "forget" })
        .checkpoint("forgot")
        .run(),
    );

    expect(run.checkpoints.forgot.records.stored.has(PICKER)).toBe(false);
    expect(run.checkpoints.forgot.records.stored.has(PICKER_WORK)).toBe(false);
  });

  it("Records R13, Fates exits (a build that persists the machine again): the second release, back, reads the picker records the first kept, and the hold the reload cut is heard unknown once (Records R16)", async () => {
    const second = checked(await confirmingInUse.run());
    const back = await rolledBack(second.checkpoints.holding.records.stored);

    const run = checked(
      await confirmingOver("wizard/rolled-forward", back.checkpoints.used.records.stored)
        .ensure(savedPicker)
        .checkpoint("restored")
        .run(),
    );

    expect(heard(run, 2, "holdSlot")).toEqual(["HoldUnsure"]);
    expect(run.checkpoints.restored.read(savedPicker)?.memory.notice).toBe(
      "the hold may have gone through",
    );
  });
});

describe("a rollback to the release whose booking has no terms step (Records R7, Fates Reset, The definition fingerprint)", () => {
  it("Records R7, Fates Reset: the first release resets the booking the second left confirming, a state it lacks, so the booking starts from picking", async () => {
    const second = checked(await confirmingInUse.run());
    const run = await rolledBack(second.checkpoints.holding.records.stored);

    expect(second.checkpoints.confirming.read(confirmingBooking)?.state).toBe("CONFIRMING");
    expect(run.checkpoints.booted.read(booking)?.state).toBe("PICKING");
  });

  it("Records I4, Restore I11: the reset booking keeps its bytes until a fresh booking saves: a boot that ensures nothing writes none of them", async () => {
    const second = checked(await confirmingInUse.run());
    const stored = second.checkpoints.holding.records.stored;

    const run = checked(
      await Story.app(wizardGrownSetup, {
        id: "wizard/rolled-back-unread",
        fixtures: [BookingFake],
      })
        .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
        .reload({ reattach: false })
        .checkpoint("booted")
        .run(),
    );

    expect(run.checkpoints.booted.records.stored.get(BOOKING)).toBe(stored.get(BOOKING));
  });

  it("Records Fates Reset, The definition fingerprint (a): the reset is reported RecordShapeChanged, since the record's stamp is the second release's", async () => {
    const second = checked(await confirmingInUse.run());
    const run = await rolledBack(second.checkpoints.holding.records.stored);

    expect(reports(run, 2)).toContain(`RecordShapeChanged ${BOOKING}`);
  });
  it("Records S10, Fates Reset: before an ensure the reset booking reads under its boot report's code, RecordShapeChanged, replaced by the first save", async () => {
    const second = checked(await confirmingInUse.run());

    const run = checked(
      await Story.app(wizardGrownSetup, { id: "wizard/rolled-back-read", fixtures: [BookingFake] })
        .world(
          ...[...second.checkpoints.holding.records.stored].map(([key, text]) =>
            Fake.storage.put(key, text),
          ),
        )
        .reload({ reattach: false })
        .checkpoint("booted")
        .run(),
    );

    const issue = run.checkpoints.booted.read(booking)?.issues[0];

    expect(issue?.code).toBe("RecordShapeChanged");
    expect(issue?.help.includes("its first save replaces the record")).toBe(true);
  });
});

describe("an upgrade to the release with a terms step (Records R7, R19; Schedules R14)", () => {
  it("Records R7, Schedules R14: the second release restores the first's held booking as held, its hold still expiring at the time saved", async () => {
    const first = checked(await slotsUsual.run());

    const run = checked(
      await confirmingOver("wizard/release-upgraded", first.checkpoints.held.records.stored)
        .ensure(confirmingBooking)
        .checkpoint("restored")
        .advance("10 minutes")
        .checkpoint("expired")
        .run(),
    );

    expect(run.checkpoints.restored.read(confirmingBooking)?.state).toBe("HELD");
    expect(run.checkpoints.restored.read(confirmingBooking)?.memory.acceptedTerms).toBe(false);
    expect(run.checkpoints.expired.read(confirmingBooking)?.state).toBe("EXPIRED");
  });

  it("Records R19, I13: each release stamps the booking it writes with its own definition: the stamps differ, and the second release's rewrite of the first's record carries the second's stamp", async () => {
    const first = checked(await slotsUsual.run());
    const second = checked(await confirmingInUse.run());
    const firstStamp = stampIn(first.checkpoints.held.records.stored, BOOKING);
    const secondStamp = stampIn(second.checkpoints.confirming.records.stored, BOOKING);

    const run = checked(
      await confirmingOver("wizard/release-restamped", first.checkpoints.held.records.stored)
        .ensure(confirmingBooking)
        .checkpoint("restored")
        .run(),
    );

    expect(Option.isSome(firstStamp)).toBe(true);
    expect(Option.isSome(secondStamp)).toBe(true);
    expect(firstStamp).not.toEqual(secondStamp);
    expect(stampIn(run.checkpoints.restored.records.stored, BOOKING)).toEqual(secondStamp);
  });

  it("Schedules R14, Turn R17 (fixtures.md E5): a hold whose end passed while no release ran expires at once when the second release boots, never a full hold later", async () => {
    const first = checked(await slotsUsual.run());

    const run = checked(
      await Story.app(wizardConfirmingSetup, {
        id: "wizard/release-past-due",
        fixtures: [BookingFake],
      })
        .world(
          ...[...first.checkpoints.held.records.stored].map(([key, text]) =>
            Fake.storage.put(key, text),
          ),
        )
        .advance("15 minutes")
        .reload({ reattach: false })
        .ensure(confirmingBooking)
        .checkpoint("restored")
        .run(),
    );

    expect(run.checkpoints.restored.read(confirmingBooking)?.state).toBe("EXPIRED");
    expect(run.checkpoints.restored.read(confirmingBooking)?.memory.slotId).toBe("");
  });
});
