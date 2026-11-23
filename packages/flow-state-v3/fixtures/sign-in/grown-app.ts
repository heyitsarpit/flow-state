import { Layer } from "effect";
import { layerIndexedDb } from "../../src/host/persistence.ts";
import { actorRef, app, runtimeSetup } from "../../src/index.ts";
import { AuthLive } from "./adapters/auth.ts";
import { ProfileLive } from "./adapters/profiles.ts";
import { authBannered } from "./app.ts";
import { AuthSessionMachine } from "./machines/session.ts";

/**
 * Elif's session, with its sign-in again.
 */
export const reauthSession = actorRef(AuthSessionMachine, { email: "elif@kamp.us" });

/**
 * The sign-in app grown with signing in again, under its app id.
 */
export const authReauth = app({
  id: "auth",
  machines: { ...authBannered.machines, session: AuthSessionMachine },
});

/**
 * The grown app's real setup, as the bannered app's.
 */
export const authReauthSetup = runtimeSetup({
  app: authReauth,
  services: Layer.mergeAll(
    AuthLive("https://auth.example"),
    ProfileLive("https://profile.example"),
    layerIndexedDb(),
  ),
  scope: "auth",
  persistence: { captureMs: 0 },
});
