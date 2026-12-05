import { Layer } from "effect";
import { layerIndexedDb } from "../../src/host/persistence.ts";
import { actorRef, app, runtimeSetup } from "../../src/index.ts";
import { AuthLive } from "./adapters/auth.ts";
import { ProfileLive } from "./adapters/profiles.ts";
import { AuthSessionMachine } from "./machines/session.ts";
import { SignInMachine } from "./machines/sign-in.ts";
import { TrustedDeviceMachine } from "./machines/trusted-device.ts";

/**
 * The sign-in screen that tells the page when a code is verified.
 */
export const screen = actorRef(SignInMachine, "screen");

/**
 * Elif's session, which tells the page why it signed out.
 */
export const elif = actorRef(AuthSessionMachine, { email: "elif@kamp.us" });

/**
 * The `n`th of the devices Elif's session trusts.
 */
export const deviceOf = (n: number) =>
  actorRef(TrustedDeviceMachine, { device: `device-${String(n)}` });

/**
 * The sign-in app whose screen and session tell the page what happened, with the devices the
 * session trusts.
 */
export const authTold = app({
  id: "auth",
  machines: {
    signIn: SignInMachine,
    session: AuthSessionMachine,
    devices: { machine: TrustedDeviceMachine, context: { session: elif } },
  },
});

/**
 * Its real setup: both services over HTTP, persisted, each capture written at once.
 */
export const authToldSetup = runtimeSetup({
  app: authTold,
  services: Layer.mergeAll(
    AuthLive("https://auth.example"),
    ProfileLive("https://profile.example"),
    layerIndexedDb(),
  ),
  scope: "auth",
  persistence: { captureMs: 0 },
});
