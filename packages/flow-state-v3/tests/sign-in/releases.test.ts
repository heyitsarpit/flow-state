import { describe, expect, it } from "vite-plus/test";
import { mainReturn, mainSession } from "../../fixtures/sign-in/app.ts";
import { ReturnTo } from "../../fixtures/sign-in/machines/return-to.ts";
import {
  GreetingReturnTo,
  greetingReturn,
  passwordForm,
  passwordOver,
  passwordRemembered,
} from "../../fixtures/sign-in/stories/releases.ts";
import { handleRetry, sessionStory } from "../../fixtures/sign-in/stories/usual.ts";
import { evidenceOf, Fake } from "../../src/host/testing/index.ts";
import { reports } from "../restore/opens.ts";
import { checked } from "../rules/rules.ts";

// Two releases of sign-in over one store. Expected results: a slot a later release adds starts
// with no saved value and its reactions start silent at the restore (Records reference table,
// `slots` and `baselines` rows, "the definition has it and the record lacks it"; Turn R22); a
// record of a machine the build no longer declares is kept byte for byte and reported RecordKept,
// and a build that declares the machine again reads it (Records R6, R13, Fates Kept(Orphan)).

const PASSWORD = "actor/Auth/PasswordSignIn/password";

describe("an upgrade to the release whose return page greets the handle (Records R15, slots rows; Turn R22)", () => {
  it("Records R15, Turn R22: the return page the first release left restores silently: the handle slot the second release added is read at the restore, and no greeting is heard", async () => {
    const first = checked(await handleRetry.run());

    expect(first.checkpoints.released.read(mainReturn)?.state).toBe("RETURNED");

    const run = checked(
      await passwordOver("sign-in/release-greeting", first.checkpoints.released.records.stored)
        .ensure(mainSession)
        .ensure(greetingReturn)
        .checkpoint("restored")
        .run(),
    );

    expect(run.checkpoints.restored.read(greetingReturn)?.state).toBe("RETURNED");
    expect(run.checkpoints.restored.read(greetingReturn)?.memory.greetings).toBe(0);
    expect(evidenceOf(run, GreetingReturnTo.E.Greeted)).toEqual([]);
  });

  it("Records R7: the return page's route and draft restore as the first release saved them, beside the field the second release added", async () => {
    const first = checked(await handleRetry.run());

    const run = checked(
      await passwordOver(
        "sign-in/release-greeting-memory",
        first.checkpoints.released.records.stored,
      )
        .ensure(mainSession)
        .ensure(greetingReturn)
        .checkpoint("restored")
        .run(),
    );

    expect(run.checkpoints.restored.read(greetingReturn)?.memory).toMatchObject({
      route: "/sozluk/effect",
      draft: "merhaba",
    });
  });
});

describe("a rollback to the release with no password sign-in (Records R6, R13; Fates Kept(Orphan))", () => {
  // The first release over the store the second left, reloaded twice, its return page used.
  const rolledBack = async () => {
    const second = checked(await passwordRemembered.run());
    const stored = second.checkpoints.remembered.records.stored;

    const run = checked(
      await sessionStory("sign-in/rolled-back")
        .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
        .reload({ reattach: false })
        .ensure(mainSession)
        .ensure(mainReturn)
        .send(mainReturn, ReturnTo.E.Save({ route: "/sozluk", draft: "" }))
        .reload()
        .checkpoint("after")
        .run(),
    );

    return { stored, run };
  };

  it("Records R6, I4: the first release keeps the password form's record byte for byte across two boots and a save of its own", async () => {
    const { stored, run } = await rolledBack();

    expect(stored.get(PASSWORD)).toEqual(expect.any(String));
    expect(run.checkpoints.after.records.stored.get(PASSWORD)).toBe(stored.get(PASSWORD));
  });

  it("Records Fates Kept(Orphan): the record of a machine the first release does not declare is reported RecordKept, once per boot, never RecordUndecodable", async () => {
    const { run } = await rolledBack();

    expect(reports(run, 2)).toContain(`RecordKept ${PASSWORD}`);
    expect(reports(run, 3)).toContain(`RecordKept ${PASSWORD}`);

    for (const open of [2, 3])
      expect(reports(run, open).filter((r) => r.endsWith(` ${PASSWORD}`))).toEqual([
        `RecordKept ${PASSWORD}`,
      ]);
  });

  it("Records Fates Kept(Orphan): a format 5 record of a machine the release does not declare is kept as an orphan, reported RecordKept, though no step can read it", async () => {
    const OLD = '{"format":5,"state":"REMEMBERED"}';

    const run = checked(
      await sessionStory("sign-in/rolled-back-format-five")
        .world(Fake.storage.put(PASSWORD, OLD))
        .reload({ reattach: false })
        .ensure(mainSession)
        .reload()
        .checkpoint("after")
        .run(),
    );

    expect(reports(run, 2)).toEqual([`RecordKept ${PASSWORD}`]);
    expect(run.checkpoints.after.records.stored.get(PASSWORD)).toBe(OLD);
  });

  it("Records Fates Kept(Orphan), exits (forget of the scope): a Runtime disposed with forget removes the kept password form with the rest of the scope", async () => {
    const second = checked(await passwordRemembered.run());

    const run = checked(
      await sessionStory("sign-in/rolled-back-forgotten")
        .world(
          ...[...second.checkpoints.remembered.records.stored].map(([key, text]) =>
            Fake.storage.put(key, text),
          ),
        )
        .reload({ reattach: false })
        .ensure(mainSession)
        .disposeRuntime({ forget: true })
        .checkpoint("forgotten")
        .run(),
    );

    expect(reports(run, 2)).toContain(`RecordKept ${PASSWORD}`);
    expect([...run.checkpoints.forgotten.records.stored.keys()]).toEqual([]);
  });

  it("Records R13, Fates exits (a build that declares it again): the second release, back, reads the password form the first release kept", async () => {
    const { run } = await rolledBack();

    const back = checked(
      await passwordOver("sign-in/rolled-forward", run.checkpoints.after.records.stored)
        .ensure(passwordForm)
        .checkpoint("restored")
        .run(),
    );

    expect(back.checkpoints.restored.read(passwordForm)?.state).toBe("REMEMBERED");
    expect(back.checkpoints.restored.read(passwordForm)?.memory).toEqual({
      email: "elif@kamp.us",
      stay: true,
    });
  });

  it("Records R13: a fate is never saved: the first release's boots leave no key the second release did not write, besides its own", async () => {
    const { stored, run } = await rolledBack();
    const after = run.checkpoints.after.records.stored;

    expect([...after.keys()].filter((k) => k.includes("PasswordSignIn"))).toEqual(
      [...stored.keys()].filter((k) => k.includes("PasswordSignIn")),
    );
  });
});

describe("a newer release's record forgotten and started again while the store refuses (Records I20, I4; Actors R21)", () => {
  it("Records I20 (image): a return page the boot kept as a newer release's, forgotten and ensured again before the refused store takes the removal, keeps what it saves: the next open restores its route", async () => {
    const run = checked(
      await sessionStory("sign-in/forget-kept-ensure")
        .ensure(mainSession)
        .ensure(mainReturn)
        .world(Fake.storage.mutate("formatPlusOne"))
        .world(Fake.storage.refuse())
        .reload()
        .dispose(mainReturn, { how: "forget" })
        .ensure(mainReturn)
        .send(mainReturn, ReturnTo.E.Save({ route: "/sozluk/later", draft: "kept" }))
        .advance("2 minutes")
        .reload()
        .ensure(mainReturn)
        .checkpoint("restored")
        .run(),
    );

    expect(run.checkpoints.restored.read(mainReturn)?.memory).toMatchObject({
      route: "/sozluk/later",
      draft: "kept",
    });
  });
});
