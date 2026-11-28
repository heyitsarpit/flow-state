import { Layer, Schema } from "effect";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { Fake, samplesOf, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import {
  actorRef,
  app,
  definition,
  deny,
  Flow,
  machine,
  runtimeSetup,
} from "../../../src/index.ts";
import { AuthLive } from "../adapters/auth.ts";
import { ProfileLive } from "../adapters/profiles.ts";
import { authGrownSetup, mainReturn, mainSession } from "../app.ts";
import { ReturnTo } from "../machines/return-to.ts";
import { Profiles } from "../server/profiles.ts";
import { AuthSession, AuthSessionMachine } from "../machines/session.ts";
import { SignInMachine } from "../machines/sign-in.ts";
import { AuthFake, ProfileFake } from "../server/layer.ts";

/**
 * The password sign-in of the second release: the email typed, remembered across reloads, and
 * whether the person asked to stay signed in.
 */
export const PasswordSignIn = definition({
  id: "Auth/PasswordSignIn",
  persist: true,
  states: ["ENTERING", "REMEMBERED"],
  events: { Email: { email: Schema.String }, StaySignedIn: { stay: Schema.Boolean }, Forget: {} },
  memory: {
    email: Flow.initial(Schema.String, ""),
    stay: Flow.initial(Schema.Boolean, false),
  },
});

/**
 * The password sign-in: an email typed is remembered for the next visit, and forgetting it clears
 * the form.
 */
export const PasswordSignInMachine = machine(PasswordSignIn, ({ S }) => ({
  default: S.ENTERING,
  on: {
    Email: { target: S.REMEMBERED, updateMemory: ({ event }) => ({ email: event.email }) },
    StaySignedIn: { updateMemory: ({ event }) => ({ stay: event.stay }) },
    Forget: { target: S.ENTERING, updateMemory: () => ({ email: "", stay: false }) },
  },
}));

/**
 * The return page of the second release: as the first, and it greets the account by its handle,
 * read as context, each time the handle changes.
 */
export const GreetingReturnTo = definition({
  id: "Auth/ReturnTo",
  persist: true,
  states: ["IDLE", "WAITING", "RETURNED"],
  events: { Save: { route: Schema.String, draft: Schema.String }, Submit: {} },
  internalEvents: {
    SessionReady: { ready: Schema.Boolean },
    Greeted: { handle: Schema.String },
  },
  memory: {
    route: Flow.initial(Schema.String, ""),
    draft: Flow.initial(Schema.String, ""),
    greetings: Flow.initial(Schema.Number, 0),
  },
  context: {
    session: Flow.context(AuthSession.S.SIGNED_IN),
    handle: Flow.context(AuthSession.M.handle),
  },
});

/**
 * The second release's return: as the first, counting each greeting.
 */
export const GreetingReturnToMachine = machine(GreetingReturnTo, ({ S, E, C }) => ({
  default: S.IDLE,
  onContext: [
    C.session.change({ event: E.SessionReady.from((ready) => ({ ready })) }),
    C.handle.change({ event: E.Greeted.from((handle) => ({ handle })) }),
  ],
  on: {
    Save: [
      {
        target: S.RETURNED,
        guard: [({ context }) => context.session === true || deny("NotReady")],
        updateMemory: ({ event }) => ({ route: event.route, draft: event.draft }),
      },
      {
        target: S.WAITING,
        updateMemory: ({ event }) => ({ route: event.route, draft: event.draft }),
      },
    ],
    SessionReady: {},
    Greeted: { updateMemory: ({ memory }) => ({ greetings: memory.greetings + 1 }) },
  },
  states: {
    WAITING: {
      on: {
        SessionReady: [
          { target: S.RETURNED, guard: [({ event }) => event.ready || deny("NotReady")] },
          {},
        ],
      },
    },
    RETURNED: { on: { Submit: { updateMemory: () => ({ draft: "" }) } } },
  },
}));

/**
 * The second release of sign-in: the first's screen and session, the greeting return page and the
 * password sign-in.
 */
export const authPassword = app({
  id: "auth",
  machines: {
    signIn: SignInMachine,
    session: AuthSessionMachine,
    returnTo: {
      machine: GreetingReturnToMachine,
      context: { session: mainSession, handle: mainSession },
    },
    password: PasswordSignInMachine,
  },
});

/**
 * The second release's real setup: the auth and profile services over HTTP, persisted, each
 * capture written at once.
 */
export const authPasswordSetup = runtimeSetup({
  app: authPassword,
  services: Layer.mergeAll(
    AuthLive("https://auth.example"),
    ProfileLive("https://profile.example"),
    layerIndexedDb(),
  ),
  scope: "auth",
  persistence: { captureMs: 0 },
});

/**
 * The second release's return page.
 */
export const greetingReturn = actorRef(GreetingReturnToMachine, "return");

/**
 * The second release's password form.
 */
export const passwordForm = actorRef(PasswordSignInMachine, "password");

/**
 * The second release over the store a release left, as a Story with no steps yet: the store's
 * records are put back before the tab reloads into this release.
 */
export const passwordOver = (id: string, stored: ReadonlyMap<string, string>) =>
  Story.app(authPasswordSetup, { id, fixtures: [AuthFake, ProfileFake], runRules })
    .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
    .reload({ reattach: false });

/**
 * The second release in use: an email typed on the password form is remembered, with the wish to
 * stay signed in.
 */
export const passwordRemembered = Story.app(authPasswordSetup, {
  id: "sign-in/release-password",
  fixtures: [AuthFake, ProfileFake],
  runRules,
})
  .ensure(passwordForm)
  .send(passwordForm, PasswordSignIn.E.Email({ email: "elif@kamp.us" }))
  .send(passwordForm, PasswordSignIn.E.StaySignedIn({ stay: true }))
  .checkpoint("remembered");

/**
 * The record the second release writes for a remembered password form, as the store holds it.
 */
export const passwordRecords: ReadonlyArray<readonly [string, string]> = [
  [
    "actor/Auth/PasswordSignIn/password",
    String.raw`{"body":{"graph":{},"instances":{},"memory":{"email":"elif@kamp.us","stay":true},"schedules":{},"slots":{},"state":"REMEMBERED"},"format":9}`,
  ],
];

/**
 * What Elif and the profile service do in the first release, for generated runs, with the second
 * release's password form put in the store: a machine the first release does not declare.
 */
export const releaseSamples = samplesOf({
  id: "auth-releases",
  story: Story.app(authGrownSetup, {
    id: "auth-releases/samples",
    fixtures: [AuthFake, ProfileFake],
    runRules,
  }),
  names: { setup: "authGrownSetup", fixtures: ["AuthFake", "ProfileFake"] },
  actors: { mainSession, mainReturn },
  servers: { Profiles },
  failures: passwordRecords.map(([key, text]) => Fake.storage.put(key, text)),
  landedFailures: [],
  values: {},
  controls: [],
  steps: (story) =>
    story
      .send(mainReturn, ReturnTo.E.Save({ route: "/sozluk/effect", draft: "merhaba" }))
      .send(mainSession, AuthSession.E.SignedIn())
      .send(mainSession, AuthSession.E.Handle({ handle: "elif-kaya" }))
      .send(mainSession, AuthSession.E.SubmitHandle()),
});
