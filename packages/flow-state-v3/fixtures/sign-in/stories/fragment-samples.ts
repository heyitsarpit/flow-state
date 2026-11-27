import { samplesOf, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { AuthFake, ProfileFake } from "../server/layer.ts";
import { authReauthSetup, reauthSession } from "../grown-app.ts";
import { AuthSession } from "../machines/session.ts";

/**
 * What a signed-in user does when asked to sign in again, for generated runs: the provider's yes
 * and no, a cancel, and signing out.
 */
export const reauthSamples = samplesOf({
  id: "sign-in-reauth",
  story: Story.app(authReauthSetup, {
    id: "sign-in-reauth/samples",
    fixtures: [AuthFake, ProfileFake],
    runRules,
  }),
  names: { setup: "authReauthSetup", fixtures: ["AuthFake", "ProfileFake"] },
  actors: { reauthSession },
  servers: {},
  failures: [],
  landedFailures: [],
  values: {},
  controls: [],
  steps: (story) =>
    story
      .send(reauthSession, AuthSession.E.SignedIn())
      .send(reauthSession, AuthSession.E.Reauthenticate())
      .send(reauthSession, AuthSession.E.ReauthRefused())
      .send(reauthSession, AuthSession.E.ReauthAccepted())
      .send(reauthSession, AuthSession.E.ReauthCancelled())
      .send(reauthSession, AuthSession.E.SignOut()),
});
