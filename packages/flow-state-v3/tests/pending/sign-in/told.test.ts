import { Effect, Layer, Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { runtimeSetup } from "../../../src/index.ts";
import { AuthApi, ProfileApi } from "../../../fixtures/sign-in/services.ts";
import { played } from "../../rules/played.ts";
import { sweptClean } from "../../fragments.ts";
import { emitBreaches, settled, toldIn } from "../channels.ts";

// The sign-in screen and session tell the page what happened, and signing in again tells it to ask
// again or go on. Expected results: Changes R1, R5, R19, I5, I14 and its Emits paragraph (a
// fragment emit holds its address); Host R3, I4.

const stories = () => import("../../../fixtures/sign-in/pending/stories.ts");

const told = async (name: keyof Awaited<ReturnType<typeof stories>>["toldStories"]) =>
  played((await stories()).toldStories[name]);

const ADA = { email: "ada@example.com" };

const ELIF = { email: "elif@kamp.us" };

describe("the screen and the session tell the page (Changes R19, I5; Host R3)", () => {
  it.fails("Changes R19: a verified code is one SignedIn from the screen; signing out at the user's word is one SignedOut", async () => {
    const run = await told("toldSignedIn");

    expect(toldIn(run)).toEqual([
      ["Auth/SignIn", "", "SignedIn", ELIF],
      ["Auth/Session", "", "SignedOut", { why: "user" }],
    ]);
  });

  it.fails("Changes R1, R19: a code submitted twice while its check is out is turned away once, and the answer tells once", async () => {
    const run = await told("toldSubmitTwice");

    expect(toldIn(run)).toEqual([["Auth/SignIn", "", "SignedIn", ADA]]);
  });

  it.fails("Changes R1, R19: wrong codes, a refused resend and the lockout tell nothing; the right code after the lockout tells once", async () => {
    const run = await told("toldOnlyOnce");

    const { screen } = await import("../../../fixtures/sign-in/pending/app.ts");

    expect(run.checkpoints.locked.read(screen)?.state).toBe("LOCKED");
    expect(toldIn(run)).toEqual([["Auth/SignIn", "", "SignedIn", ADA]]);
  });

  it.fails("Changes I14, R5: an idle sign-out says idle once; a reload signed out or signed in says nothing", async () => {
    const run = await told("toldIdle");

    expect(toldIn(run)).toEqual([["Auth/Session", "", "SignedOut", { why: "idle" }]]);
  });

  it.fails("Changes R1: a throttled screen never verifies and tells nothing", async () => {
    const run = await told("toldThrottled");

    expect(toldIn(run)).toEqual([]);
  });

  it.fails("Changes I5: every emit follows its own turn's Turn and Published records, in every Story that tells", async () => {
    for (const story of Object.values((await stories()).toldStories))
      // oxlint-disable-next-line no-await-in-loop -- one Story at a time: each is its own world
      expect(emitBreaches(await played(story))).toEqual([]);
  });

  it.fails("Changes I14: a reload at every step of the Stories that tell breaks no run rule", async () => {
    await sweptClean(Object.values((await stories()).toldStories));
  });
});

describe("signing in again tells the page (Changes Emits: a fragment emit holds its address)", () => {
  it.fails("Changes R19: each refusal asks again under the step's slot; the yes tells the page to go on in the turn the step exits", async () => {
    const run = await told("toldReauth");

    expect(toldIn(run)).toEqual([
      ["Auth/Session", "REAUTH", "AskAgain", {}],
      ["Auth/Session", "REAUTH", "AskAgain", {}],
      ["Auth/Session", "REAUTH", "Passed", { email: "elif@kamp.us" }],
      ["Auth/Session", "", "SignedOut", { why: "user" }],
    ]);

    const passed = run.evidence.findIndex((e) => e._tag === "Emitted" && e.name === "Passed");
    const turn = run.evidence.slice(0, passed).findLast((e) => e._tag === "Turn");

    expect(turn?._tag === "Turn" ? turn.steps : []).toContainEqual({
      _tag: "End",
      address: "REAUTH",
      cause: "Exit",
    });
  });

  it.fails("Changes I14, R19: a reload at the retry screen says nothing; the next refusal asks again; the step's own timer signs out, said as idle", async () => {
    const run = await told("toldReauthReloaded");

    expect(toldIn(run)).toEqual([
      ["Auth/Session", "REAUTH", "AskAgain", {}],
      ["Auth/Session", "REAUTH", "AskAgain", {}],
      ["Auth/Session", "", "SignedOut", { why: "idle" }],
    ]);
  });
});

describe("a listener reads the screen state of its turn's publication (Host R3, I4)", () => {
  it.fails("Changes R19 (S2 under one sign-out): the session says it signed out once, and every one of 128 devices hears it", async () => {
    const run = await told("toldManyDevices");
    const { deviceOf } = await import("../../../fixtures/sign-in/pending/app.ts");
    const { DEVICES } = await stories();

    expect(toldIn(run)).toEqual([["Auth/Session", "", "SignedOut", { why: "user" }]]);

    for (let n = 0; n < DEVICES; n += 1) {
      expect(run.checkpoints["signed in"].read(deviceOf(n))?.memory.signedIn).toBe(true);
      expect(run.checkpoints["signed out"].read(deviceOf(n))?.memory.signedIn).toBe(false);
    }
  });

  it.fails("Host I4: a listener at the sign-out reads every one of 128 devices signed out, though their updates take more steps than one drain serves", async () => {
    const { authTold, elif, deviceOf } = await import("../../../fixtures/sign-in/pending/app.ts");
    const { AuthSession } = await import("../../../fixtures/sign-in/pending/session.ts");
    const { DEVICES } = await stories();
    // A test double of the auth and profile servers: this checks when the host delivers, not what a
    // server answers.
    const services = Layer.mergeAll(
      Layer.succeed(AuthApi, AuthApi.of({ begin: () => Effect.void, verify: () => Effect.void })),
      Layer.succeed(
        ProfileApi,
        ProfileApi.of({
          me: () => Effect.succeed({ handle: "elif", refreshToken: "r1" }),
          setUsername: ({ handle }) => Effect.succeed({ handle }),
        }),
      ),
    );
    const runtime = runtimeSetup({ app: authTold, services }).construct();
    Effect.runSync(runtime.ready());
    const session = runtime.ensureActor(elif);
    const devices = Array.from({ length: DEVICES }, (_, n) => runtime.ensureActor(deviceOf(n)));
    const signedIn = (n: number) =>
      Option.exists(devices[n]?.getSnapshot() ?? Option.none(), (s) => s.memory.signedIn);

    session.send(AuthSession.E.SignedIn());
    expect(await settled(runtime, () => signedIn(DEVICES - 1))).toBe(true);

    const heard = await new Promise<ReadonlyArray<boolean>>((resolve) => {
      session.onEmit({ SignedOut: () => resolve(devices.map((_, n) => signedIn(n))) });
      session.send(AuthSession.E.SignOut());
    });

    expect(heard.filter(Boolean)).toEqual([]);
  });
});
