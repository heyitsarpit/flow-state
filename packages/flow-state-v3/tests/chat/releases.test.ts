import { describe, expect, it } from "vite-plus/test";
import { me } from "../../fixtures/chat/app.ts";
import { adaKept, sessionMe, sharedComputerOver } from "../../fixtures/chat/stories/releases.ts";
import { chatStory } from "../../fixtures/chat/stories/usual.ts";
import { Fake } from "../../src/host/testing/index.ts";
import { reports } from "../restore/opens.ts";
import { checked } from "../rules/rules.ts";

// A release for shared computers stops keeping who is signed in. Expected results: a record of a
// machine now declared `persist: false` is neither read nor written, kept and reported
// RecordNotPersisted at each boot, and a build that persists the machine again reads it (Records
// R8, Fates Kept(NotPersisted)).

const ACCOUNT = "actor/Chat/Account/me";

describe("a release for shared computers (Records R8, I4; Fates Kept(NotPersisted))", () => {
  const shared = async () => {
    const first = checked(await adaKept.run());
    const stored = first.checkpoints["signed in"].records.stored;

    const run = checked(
      await sharedComputerOver("chat/release-shared-computer", stored)
        .ensure(sessionMe)
        .checkpoint("booted")
        .reload()
        .checkpoint("again")
        .run(),
    );

    return { stored, run };
  };

  it("Records R8: the account, no longer kept, starts signed out: Ada's saved sign-in is not read", async () => {
    const { run } = await shared();

    expect(run.checkpoints.booted.read(sessionMe)?.state).toBe("SIGNED_OUT");
    expect(run.checkpoints.booted.read(sessionMe)?.memory).toEqual({ who: "" });
  });

  it("Records R8, I4: the saved account keeps its bytes across two boots and is reported RecordNotPersisted at each", async () => {
    const { stored, run } = await shared();

    expect(run.checkpoints.again.records.stored.get(ACCOUNT)).toBe(stored.get(ACCOUNT));

    for (const open of [2, 3])
      expect(reports(run, open).filter((r) => r.endsWith(` ${ACCOUNT}`))).toEqual([
        `RecordNotPersisted ${ACCOUNT}`,
      ]);
  });

  it("Records Fates Kept(NotPersisted), exits: the first release, back, reads Ada's sign-in", async () => {
    const { run } = await shared();

    const back = checked(
      await chatStory("chat/release-shared-back")
        .world(
          ...[...run.checkpoints.again.records.stored].map(([key, text]) =>
            Fake.storage.put(key, text),
          ),
        )
        .reload({ reattach: false })
        .ensure(me)
        .checkpoint("restored")
        .run(),
    );

    expect(back.checkpoints.restored.read(me)?.memory.who).toBe("ada");
  });
});
