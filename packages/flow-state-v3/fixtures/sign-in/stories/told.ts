import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { Auth, CODE } from "../server/auth.ts";
import { AuthFake, ProfileFake } from "../server/layer.ts";
import { Profiles } from "../server/profiles.ts";
import { authToldSetup, deviceOf, elif, screen } from "../told-app.ts";
import { AuthSession } from "../machines/session.ts";
import { SignIn } from "../machines/sign-in.ts";

const ADA = "ada@example.com";

const ELIF = "elif@kamp.us";

/**
 * The sign-in app whose screen and session tell the page, over its port fakes, with no steps yet.
 */
export const toldStory = (id: string) =>
  Story.app(authToldSetup, { id, fixtures: [AuthFake, ProfileFake], runRules });

/**
 * Elif types her email and the code she was sent: the screen tells the page once that she signed
 * in; the page opens her session, which later signs out at her word and says so.
 */
export const toldSignedIn = toldStory("sign-in/told-signed-in")
  .world(Profiles.saved({ email: ELIF, handle: "elif" }))
  .ensure(screen)
  .send(screen, SignIn.E.Email({ email: ELIF }))
  .emits(screen, [])
  .send(screen, SignIn.E.Code({ code: CODE }))
  .emits(screen, [{ name: "SignedIn", payload: { email: ELIF } }])
  .checkpoint("signed in")
  .ensure(elif)
  .send(elif, AuthSession.E.SignedIn())
  .emits(elif, [])
  .send(elif, AuthSession.E.SignOut())
  .emits(elif, [{ name: "SignedOut", payload: { why: "user" } }])
  .checkpoint("signed out");

/**
 * Wrong codes, a refused resend in the cooldown and the lockout tell the page nothing; after the
 * lockout ends the right code tells it once. Wrong ending: a page told on every answer, or on the
 * lockout, would leave the screen while the user is still locked out.
 */
export const toldOnlyOnce = toldStory("sign-in/told-only-once")
  .ensure(screen)
  .send(screen, SignIn.E.Email({ email: ADA }))
  .send(screen, SignIn.E.Resend())
  .send(screen, SignIn.E.Resend())
  .advance("30 seconds")
  .send(screen, SignIn.E.Code({ code: "000000" }))
  .send(screen, SignIn.E.Code({ code: "000001" }))
  .send(screen, SignIn.E.Code({ code: "000002" }))
  .send(screen, SignIn.E.Code({ code: "000003" }))
  .send(screen, SignIn.E.Code({ code: "000004" }))
  .send(screen, SignIn.E.Code({ code: CODE }))
  .emits(screen, [])
  .checkpoint("locked")
  .advance("5 minutes")
  .send(screen, SignIn.E.Code({ code: CODE }))
  .emits(screen, [{ name: "SignedIn", payload: { email: ADA } }])
  .checkpoint("signed in");

/**
 * The code submitted twice while its check is on the wire: the second is turned away, and the
 * answer tells the page once.
 */
export const toldSubmitTwice = toldStory("sign-in/told-submit-twice")
  .ensure(screen)
  .send(screen, SignIn.E.Email({ email: ADA }))
  .world(Auth.verify.hold())
  .send(screen, SignIn.E.Code({ code: CODE }))
  .send(screen, SignIn.E.Code({ code: CODE }))
  .emits(screen, [])
  .world(Auth.verify.release())
  .emits(screen, [{ name: "SignedIn", payload: { email: ADA } }])
  .checkpoint("signed in");

/**
 * Throttled on the first request: no code was sent, so the one typed is wrong, and the screen
 * never tells the page.
 */
export const toldThrottled = toldStory("sign-in/told-throttled")
  .world(Auth.throttle({}))
  .ensure(screen)
  .send(screen, SignIn.E.Email({ email: ADA }))
  .send(screen, SignIn.E.Code({ code: CODE }))
  .emits(screen, [])
  .checkpoint("throttled");

/**
 * Elif sits idle past the policy: the session signs out and says it was idle; a reload of the
 * signed-out page says nothing; signing in again and reloading while signed in says nothing
 * either.
 */
export const toldIdle = toldStory("sign-in/told-idle")
  .world(Profiles.saved({ email: ELIF, handle: "elif" }))
  .ensure(elif)
  .send(elif, AuthSession.E.SignedIn())
  .advance("15 minutes")
  .emits(elif, [{ name: "SignedOut", payload: { why: "idle" } }])
  .checkpoint("idle")
  .reload()
  .send(elif, AuthSession.E.SignedIn())
  .reload()
  .emits(elif, [])
  .checkpoint("reloaded in");

/**
 * Signing in again: a refused answer asks the page to put the cursor back, twice; an accepted
 * one tells it to go on, in the turn the step exits; then Elif starts again and signs out
 * mid-prompt, which says so and nothing from the step.
 */
export const toldReauth = toldStory("sign-in/told-reauth")
  .world(Profiles.saved({ email: ELIF, handle: "elif" }))
  .ensure(elif)
  .send(elif, AuthSession.E.SignedIn())
  .send(elif, AuthSession.E.Reauthenticate())
  .send(elif, AuthSession.E.ReauthRefused())
  .send(elif, AuthSession.E.ReauthRefused())
  .emits(elif, [
    { name: "AskAgain", payload: {}, address: "REAUTH" },
    { name: "AskAgain", payload: {}, address: "REAUTH" },
  ])
  .send(elif, AuthSession.E.ReauthAccepted())
  .emits(elif, [{ name: "Passed", payload: { email: ELIF }, address: "REAUTH" }])
  .checkpoint("passed")
  .send(elif, AuthSession.E.Reauthenticate())
  .send(elif, AuthSession.E.SignOut())
  .emits(elif, [{ name: "SignedOut", payload: { why: "user" } }])
  .checkpoint("signed out mid-prompt");

/**
 * A reload at the sign-in-again retry screen says nothing; the next refusal asks again; two
 * minutes with no answer sign the session out, which says it was idle.
 */
export const toldReauthReloaded = toldStory("sign-in/told-reauth-reloaded")
  .world(Profiles.saved({ email: ELIF, handle: "elif" }))
  .ensure(elif)
  .send(elif, AuthSession.E.SignedIn())
  .send(elif, AuthSession.E.Reauthenticate())
  .send(elif, AuthSession.E.ReauthRefused())
  .emits(elif, [{ name: "AskAgain", payload: {}, address: "REAUTH" }])
  .reload()
  .emits(elif, [])
  .send(elif, AuthSession.E.ReauthRefused())
  .emits(elif, [{ name: "AskAgain", payload: {}, address: "REAUTH" }])
  .advance("2 minutes")
  .emits(elif, [{ name: "SignedOut", payload: { why: "idle" } }])
  .checkpoint("timed out");

/**
 * How many devices the many-devices Story binds to one session: more than one drain serves, so
 * the sign-out's context updates span several steps of one slice.
 */
export const DEVICES = 128;

/**
 * Elif's session with {@link DEVICES} trusted devices reading it signs in and out: it says so
 * once, and every device hears each change in the same slice.
 */
export const toldManyDevices = Array.from({ length: DEVICES }, (_, n) => n)
  .reduce(
    (story, n) => story.ensure(deviceOf(n)),
    toldStory("sign-in/load-told-many-devices")
      .world(Profiles.saved({ email: ELIF, handle: "elif" }))
      .ensure(elif),
  )
  .send(elif, AuthSession.E.SignedIn())
  .checkpoint("signed in")
  .send(elif, AuthSession.E.SignOut())
  .emits(elif, [{ name: "SignedOut", payload: { why: "user" } }])
  .checkpoint("signed out");

/**
 * Every Story of the sign-in app that tells the page, by name.
 */
export const toldStories = {
  toldSignedIn,
  toldOnlyOnce,
  toldIdle,
  toldReauth,
  toldReauthReloaded,
  toldManyDevices,
  toldThrottled,
  toldSubmitTwice,
};
