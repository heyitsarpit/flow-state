import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { Profiles } from "../server/profiles.ts";
import { AuthFake, ProfileFake } from "../server/layer.ts";
import { authReauthSetup, reauthSession } from "../grown-app.ts";
import { AuthSession } from "../machines/session.ts";

/**
 * Elif signed in with a saved handle, asked to sign in again: every sign-in-again Story starts
 * here.
 */
export const reauthing = (id: string) =>
  Story.app(authReauthSetup, { id, fixtures: [AuthFake, ProfileFake], runRules })
    .world(Profiles.saved({ email: "elif@kamp.us", handle: "elif" }))
    .ensure(reauthSession)
    .send(reauthSession, AuthSession.E.SignedIn())
    .send(reauthSession, AuthSession.E.Reauthenticate());

/**
 * A refused answer, then an accepted one: signed in again by the exit, nothing noted.
 */
export const reauthConfirmed = reauthing("sign-in/reauth-confirmed")
  .checkpoint("prompt")
  .send(reauthSession, AuthSession.E.ReauthRefused())
  .send(reauthSession, AuthSession.E.ReauthAccepted())
  .checkpoint("confirmed");

/**
 * Signing out mid-prompt: the session's own transition interrupts the sign-in again, noted once.
 */
export const reauthSignedOut = reauthing("sign-in/reauth-signed-out")
  .send(reauthSession, AuthSession.E.SignOut())
  .checkpoint("signed out");

/**
 * A reload at the retry screen keeps it; two minutes on, it times out by its exit.
 */
export const reauthReloaded = reauthing("sign-in/reauth-reloaded")
  .send(reauthSession, AuthSession.E.ReauthRefused())
  .checkpoint("retry")
  .reload()
  .checkpoint("reloaded")
  .advance("2 minutes")
  .checkpoint("timed out");

/**
 * Every sign-in-again Story, by name.
 */
export const reauthStories = { reauthConfirmed, reauthSignedOut, reauthReloaded };
