import { Schema } from "effect";
import { definition, deny, Flow, machine } from "../../../src/index.ts";
import { me } from "../operations/reads.ts";
import { setUsername } from "../operations/writes.ts";
import { Reauth } from "./reauth.ts";

// The activity counter a tab broadcasts, as text such as "17"; a report the page cannot read
// throws, as a parser does.
const countOf = (report: string) => {
  if (!/^\d+$/.test(report)) throw new Error(`unreadable activity report "${report}"`);

  return Number(report);
};

/**
 * A signed-in account's session, named by its email and kept across reloads: its handle, first
 * computed from the email, its refresh token, kept out of outside snapshots, whether the
 * redirect after sign-up is held while the handle is saved, the last activity report the tabs
 * broadcast, and how long the organisation's policy lets a session sit idle, in milliseconds.
 */
export const AuthSession = definition({
  id: "Auth/Session",
  persist: true,
  states: [
    "SIGNED_OUT",
    "LOADING",
    "CHOOSING",
    "CONFIRMING",
    "SAVING",
    "HANDLE_FAILED",
    "SIGNED_IN",
    { REAUTH: Reauth },
  ],
  events: {
    SignedIn: {},
    Handle: { handle: Schema.String },
    SubmitHandle: {},
    ConfirmHandle: {},
    Retry: {},
    Activity: { report: Schema.String },
    PolicyLoaded: { idleMs: Schema.Number },
    VideoStarted: {},
    SignOut: {},
    Reauthenticate: {},
    ReauthAccepted: {},
    ReauthRefused: {},
    ReauthCancelled: {},
  },
  internalEvents: {
    Saved: { handle: Schema.String },
    Refused: { handle: Schema.String },
    NotSaved: { why: Schema.String },
    SaveUnsure: Flow.uncertain({}),
    MeRead: { handle: Schema.String, refreshToken: Schema.String },
    MeFailed: {},
    TimedOut: {},
  },
  memory: {
    email: Flow.input(Schema.String),
    handle: Flow.initial(Schema.String, ""),
    refreshToken: Flow.private(Flow.initial(Schema.String, "")),
    edited: Flow.initial(Schema.Boolean, false),
    held: Flow.initial(Schema.Boolean, false),
    saved: Flow.initial(Schema.String, ""),
    notice: Flow.initial(Schema.String, ""),
    report: Flow.initial(Schema.String, "0"),
    idleMs: Flow.initial(Schema.Number, 900_000),
    watching: Flow.initial(Schema.Boolean, false),
  },
  operations: ({ E }) => ({
    save: setUsername.outcomes({
      success: E.Saved.from((v) => ({ handle: v.handle })),
      failure: { Taken: E.Refused.from((e) => ({ handle: e.handle })) },
      notSent: E.NotSaved.from((e) => ({ why: e._tag })),
      unknown: E.SaveUnsure,
    }),
    me: me.outcomes({
      success: E.MeRead.from((v) => v),
      failure: { Unanswered: E.MeFailed, Defect: E.MeFailed, Interrupted: E.MeFailed },
    }),
  }),
  schedules: { idle: { restartOn: Schema.Number, pausedBy: ["video"] } },
  emits: { SignedOut: { why: Schema.Literals(["idle", "user"]) } },
});

/**
 * The handle a session would save: the one typed or loaded, a blank one included once typed, else
 * the email's prefix, derived where it is read.
 */
export const chosen = (memory: typeof AuthSession.Memory.Type) => {
  if (memory.edited || memory.handle !== "") return memory.handle;

  return memory.email.split("@")[0] ?? "";
};

const handleOf = ({ memory }: { readonly memory: typeof AuthSession.Memory.Type }) => ({
  email: memory.email,
  handle: chosen(memory),
});

const account = ({ memory }: { readonly memory: typeof AuthSession.Memory.Type }) => ({
  email: memory.email,
});

/**
 * The session: signing in reads the account; one with no saved handle is new and chooses one; a blank one is skipped and never saved; an unedited
 * prefill asks to be confirmed; a save holds the redirect until it lands, and a refused or unsure
 * one keeps the handle and the hold until a retry lands: an unsure save is sent once more by itself,
 * then again as the same Attempt on Retry; a refused one is saved anew. A signed-in session is
 * signed out once it has sat idle for the policy's time; each new activity count starts the wait
 * again, and a playing video pauses it until the user is active again. A policy longer than the
 * longest timer, or an activity report the page cannot read, is the session's issue until the next
 * policy or report. A sensitive change asks the user to sign in again first; signing out meanwhile
 * interrupts it, which the session notes. Signing out tells the page once why: idle, so it can say
 * the session timed out, or the user's own.
 */
export const AuthSessionMachine = machine(AuthSession, ({ S, E, O, emits }) => ({
  default: S.SIGNED_OUT,
  on: {
    Handle: { updateMemory: ({ event }) => ({ handle: event.handle, edited: true }) },
    MeRead: {},
    MeFailed: {},
    NotSaved: {},
    Activity: { updateMemory: ({ event }) => ({ report: event.report, watching: false }) },
    VideoStarted: { updateMemory: () => ({ watching: true }) },
    PolicyLoaded: { updateMemory: ({ event }) => ({ idleMs: event.idleMs }) },
  },
  states: {
    SIGNED_OUT: { on: { SignedIn: { target: S.LOADING, actions: [O.me.lookup(account)] } } },
    LOADING: {
      on: {
        MeRead: [
          {
            target: S.CHOOSING,
            guard: [({ event }) => event.handle === "" || deny("HasHandle")],
            updateMemory: ({ event }) => ({ refreshToken: event.refreshToken }),
          },
          {
            target: S.SIGNED_IN,
            updateMemory: ({ event }) => ({
              refreshToken: event.refreshToken,
              handle: event.handle,
              saved: event.handle,
            }),
          },
        ],
        MeFailed: {
          target: S.SIGNED_OUT,
          updateMemory: () => ({ notice: "we could not load your account" }),
        },
      },
    },
    CHOOSING: {
      on: {
        SubmitHandle: [
          {
            target: S.SIGNED_IN,
            guard: [({ memory }) => chosen(memory) === "" || deny("HasHandle")],
          },
          { target: S.CONFIRMING, guard: [({ memory }) => !memory.edited || deny("Edited")] },
          {
            target: S.SAVING,
            updateMemory: () => ({ held: true, notice: "" }),
            actions: [O.save.commit(handleOf)],
          },
        ],
      },
    },
    CONFIRMING: {
      on: {
        ConfirmHandle: {
          target: S.SAVING,
          updateMemory: () => ({ held: true, notice: "" }),
          actions: [O.save.commit(handleOf)],
        },
        SubmitHandle: {
          target: S.SAVING,
          updateMemory: () => ({ held: true, notice: "" }),
          actions: [O.save.commit(handleOf)],
        },
      },
    },
    SAVING: {
      on: {
        SubmitHandle: { actions: [O.save.commit(handleOf)] },
        Saved: {
          target: S.SIGNED_IN,
          updateMemory: ({ event }) => ({
            held: false,
            handle: event.handle,
            saved: event.handle,
          }),
        },
        Refused: {
          target: S.HANDLE_FAILED,
          updateMemory: ({ event }) => ({ notice: `${event.handle} is taken` }),
        },
        SaveUnsure: [
          { guard: [O.save.retryable(account, { times: 1 })], actions: [O.save.retry(account)] },
          {
            target: S.HANDLE_FAILED,
            updateMemory: () => ({ notice: "we could not save your handle" }),
          },
        ],
        NotSaved: [
          { guard: [({ event }) => event.why === "Rejected" || deny("NotADoubleSubmit")] },
          {
            target: S.HANDLE_FAILED,
            updateMemory: ({ event }) => ({ notice: `not saved: ${event.why}` }),
          },
        ],
      },
    },
    HANDLE_FAILED: {
      on: {
        Retry: [
          {
            target: S.SAVING,
            guard: [O.save.retryable(account, { times: 3 })],
            updateMemory: () => ({ notice: "" }),
            actions: [O.save.retry(account)],
          },
          {
            target: S.SAVING,
            updateMemory: () => ({ held: true, notice: "" }),
            actions: [O.save.commit(handleOf)],
          },
        ],
        SubmitHandle: {
          target: S.SAVING,
          updateMemory: () => ({ held: true, notice: "" }),
          actions: [O.save.commit(handleOf)],
        },
      },
    },
    REAUTH: {
      input: ({ memory }) => ({ email: memory.email }),
      callbacks: {
        onInterrupted: {
          updateMemory: ({ payload }) => ({
            notice: `sign-in again for ${payload.email} interrupted`,
          }),
        },
      },
      exits: {
        Confirmed: { target: S.SIGNED_IN, updateMemory: () => ({ notice: "" }) },
        Cancelled: S.SIGNED_IN,
        TimedOut: { target: S.SIGNED_OUT, emit: [emits.SignedOut({ why: "idle" })] },
      },
      on: {
        ReauthAccepted: { raise: [E.REAUTH.Accepted] },
        ReauthRefused: { raise: [E.REAUTH.Refused] },
        ReauthCancelled: { raise: [E.REAUTH.Cancel] },
        SignOut: { target: S.SIGNED_OUT, emit: [emits.SignedOut({ why: "user" })] },
      },
    },
    SIGNED_IN: {
      on: {
        TimedOut: { target: S.SIGNED_OUT, emit: [emits.SignedOut({ why: "idle" })] },
        SignOut: { target: S.SIGNED_OUT, emit: [emits.SignedOut({ why: "user" })] },
        Reauthenticate: S.REAUTH,
      },
      schedules: {
        idle: {
          schedule: ({ memory }) => memory.idleMs,
          send: E.TimedOut,
          armOn: [Flow.entry],
          restartOn: ({ memory }) => countOf(memory.report),
          paused: { video: ({ memory }) => memory.watching },
        },
      },
    },
  },
}));
