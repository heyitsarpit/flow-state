import { Data, Effect, Layer, Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Evidence } from "../../src/host/internals.ts";
import { attachInspector, type EvidenceOf } from "../../src/host/inspect.ts";
import type { Scripted } from "../../src/host/testing/index.ts";
import { type FlowError, runtimeSetup } from "../../src/index.ts";
import { DEVICES, toldStories } from "../../fixtures/sign-in/stories/told.ts";
import { AuthApi, ProfileApi } from "../../fixtures/sign-in/services.ts";
import { played } from "../rules/played.ts";
import { sweptClean } from "../fragments.ts";
import { emitBreaches, settled } from "../rules/emits.ts";

// The sign-in screen and session tell the page what happened, and signing in again tells it to ask
// again or go on. Each Story's `emits` steps hold the exact ordered emits since the step before
// (Testing O1). Expected results: Changes R1, R5, R19, I5, I14 and its Emits paragraph (a fragment
// emit holds its address); Host R3, I4 and its Emits paragraph (owed turns are never delivered).

// A test double of the auth and profile servers: these tests check when the host delivers, not
// what a server answers, and no host route reaches a fake server outside a Story.
const doubles = Layer.mergeAll(
  Layer.succeed(AuthApi, AuthApi.of({ begin: () => Effect.void, verify: () => Effect.void })),
  Layer.succeed(
    ProfileApi,
    ProfileApi.of({
      me: () => Effect.succeed({ handle: "elif", refreshToken: "r1" }),
      setUsername: ({ handle }) => Effect.succeed({ handle }),
    }),
  ),
);

// Elif's session with the Story's many devices, signed in on a Runtime of the grown app.
const signedInMany = async () => {
  const { authTold, elif, deviceOf } = await import("../../fixtures/sign-in/told-app.ts");
  const { AuthSession } = await import("../../fixtures/sign-in/machines/session.ts");

  const runtime = runtimeSetup({ app: authTold, services: doubles }).construct();
  Effect.runSync(runtime.ready());
  const session = runtime.ensureActor(elif);
  const devices = Array.from({ length: DEVICES }, (_, n) => runtime.ensureActor(deviceOf(n)));

  const signedIn = (n: number) =>
    Option.exists(devices[n]?.getSnapshot() ?? Option.none(), (s) => s.memory.signedIn);

  session.send(AuthSession.E.SignedIn());
  expect(await settled(runtime, () => signedIn(DEVICES - 1))).toBe(true);

  return { runtime, session, devices, signedIn, AuthSession };
};

describe("the screen and the session tell the page (Changes R19, I5; Host R3)", () => {
  it("Changes R19: a verified code is one SignedIn from the screen; signing out at the user's word is one SignedOut", async () => {
    const run = await played(toldStories.toldSignedIn);

    expect(run.end.read((await import("../../fixtures/sign-in/told-app.ts")).elif)?.state).toBe(
      "SIGNED_OUT",
    );
  });

  it("Changes R1, R19: wrong codes, a refused resend and the lockout tell nothing; the right code after the lockout tells once", async () => {
    const run = await played(toldStories.toldOnlyOnce);
    const { screen } = await import("../../fixtures/sign-in/told-app.ts");

    expect(run.checkpoints.locked.read(screen)?.state).toBe("LOCKED");
    expect(run.checkpoints["signed in"].read(screen)?.state).toBe("DONE");
  });

  it("Changes R1, R19: a code submitted twice while its check is out is turned away once, and the answer tells once", async () => {
    const run = await played(toldStories.toldSubmitTwice);
    const { screen } = await import("../../fixtures/sign-in/told-app.ts");

    expect(run.checkpoints["signed in"].read(screen)?.state).toBe("DONE");
  });

  it("Changes I14, R5: an idle sign-out says idle once; a reload signed out or signed in says nothing", async () => {
    const run = await played(toldStories.toldIdle);
    const { elif } = await import("../../fixtures/sign-in/told-app.ts");

    expect(run.checkpoints["reloaded in"].read(elif)?.state).toBe("SIGNED_IN");
  });

  it("Changes R1: a throttled screen never verifies and tells nothing", async () => {
    const run = await played(toldStories.toldThrottled);
    const { screen } = await import("../../fixtures/sign-in/told-app.ts");

    expect(run.checkpoints.throttled.read(screen)?.state).toBe("CODE");
  });

  it("Changes I5: every emit follows its own turn's Turn and Published records, in every Story that tells", async () => {
    let recorded = 0;

    for (const story of Object.values<Scripted<string>>(toldStories)) {
      // oxlint-disable-next-line no-await-in-loop -- one Story at a time: each is its own world
      const run = await played(story);

      expect(emitBreaches(run)).toEqual([]);
      recorded += run.evidence.filter(Evidence.$is("Emitted")).length;
    }

    expect(recorded).toBe(13);
  });

  it("Changes I14: a reload at sampled steps of the Stories that tell breaks no run rule and tells nothing more", async () => {
    await sweptClean(Object.values(toldStories));
  });
});

describe("signing in again tells the page (Changes Emits: a fragment emit holds its address)", () => {
  it("Changes R19: each refusal asks again under the step's slot; the yes tells the page to go on in the turn the step exits", async () => {
    const run = await played(toldStories.toldReauth);
    const passed = run.evidence.findIndex((e) => Evidence.$is("Emitted")(e) && e.name === "Passed");
    const turn = run.evidence.slice(0, passed).findLast(Evidence.$is("Turn"));

    expect(Evidence.$is("Turn")(turn) ? turn.steps : []).toContainEqual(
      Data.taggedEnum<EvidenceOf<"Turn">["steps"][number]>().End({
        address: "REAUTH",
        cause: "Exit",
      }),
    );
  });

  it("Changes I14, R19: a reload at the retry screen says nothing; the next refusal asks again; the step's own timer signs out, said as idle", async () => {
    const run = await played(toldStories.toldReauthReloaded);
    const { elif } = await import("../../fixtures/sign-in/told-app.ts");

    expect(run.checkpoints["timed out"].read(elif)?.state).toBe("SIGNED_OUT");
  });
});

describe("a listener reads the screen state of its turn's publication (Host R3, I4)", () => {
  it("Changes R19 (S2 under one sign-out): the session says it signed out once, and every one of 128 devices hears it", async () => {
    const run = await played(toldStories.toldManyDevices);
    const { deviceOf } = await import("../../fixtures/sign-in/told-app.ts");

    for (let n = 0; n < DEVICES; n += 1) {
      expect(run.checkpoints["signed in"].read(deviceOf(n))?.memory.signedIn).toBe(true);
      expect(run.checkpoints["signed out"].read(deviceOf(n))?.memory.signedIn).toBe(false);
    }
  });

  it("Host I4: a listener at the sign-out reads every one of 128 devices signed out, though their updates take more steps than one drain serves", async () => {
    const { runtime, session, devices, signedIn, AuthSession } = await signedInMany();
    const heard: Array<ReadonlyArray<boolean>> = [];

    session.onEmit({ SignedOut: () => void heard.push(devices.map((_, n) => signedIn(n))) });
    session.send(AuthSession.E.SignOut());
    await settled(runtime, () => heard.length > 0);

    expect(heard.map((seen) => seen.filter(Boolean))).toEqual([[]]);
  });

  it("Host R3: an emit is delivered even when its turn changes no snapshot: a second refusal at the retry screen asks again", async () => {
    const { runtime, session, AuthSession } = await signedInMany();
    const asked: Array<string> = [];

    session.onEmit({ REAUTH: { AskAgain: () => void asked.push("again") } });
    session.send(AuthSession.E.Reauthenticate());
    session.send(AuthSession.E.ReauthRefused());
    const retry = session.getSnapshot();
    session.send(AuthSession.E.ReauthRefused());
    await settled(runtime, () => asked.length >= 2);

    expect(session.getSnapshot()).toEqual(retry);
    expect(asked).toEqual(["again", "again"]);
  });

  it("Host Emits: a Runtime disposed while the sign-out's slice still owes mail never delivers its emit, though it is recorded", async () => {
    const { runtime, session, AuthSession } = await signedInMany();
    const heard: Array<string> = [];
    const recorded: Array<string> = [];
    let disposal: Effect.Effect<void, FlowError> = Effect.void;

    session.onEmit({ SignedOut: ({ why }) => void heard.push(why) });
    attachInspector(runtime, (e) => {
      if (Evidence.$is("Emitted")(e)) recorded.push(e.name);

      if (Evidence.$is("Turn")(e) && e.actor.machine === AuthSession.id)
        disposal = runtime.dispose();
    });
    session.send(AuthSession.E.SignOut());
    await Effect.runPromise(disposal);

    expect(recorded).toEqual(["SignedOut"]);
    expect(heard).toEqual([]);
  });
});
