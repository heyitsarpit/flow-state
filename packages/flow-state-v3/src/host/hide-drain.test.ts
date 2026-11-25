// @vitest-environment happy-dom
import { Effect, Layer, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { actorRef, app, definition, Flow, machine, runtimeSetup, send } from "../index.ts";
import { Fake } from "./testing/index.ts";
import { Store } from "./store.ts";

// Host R1: a hide serves the owed mail first, in its own call, then captures, so the batch a hide
// issues holds what that mail changed. The page hides in the task of the turn that owes the mail,
// which no Story step can do (a Story's step ends quiet), so the Runtime is built by the public
// route and the page hides by its own event.

const LETTERS = 1000;

const Inbox = definition({
  id: "HideDrain/Inbox",
  persist: true,
  states: ["OPEN"],
  events: { Deliver: { n: Schema.Number } },
  memory: { received: Flow.initial(Schema.Number, 0) },
});

const InboxMachine = machine(Inbox, ({ S }) => ({
  default: S.OPEN,
  on: { Deliver: { updateMemory: ({ memory }) => ({ received: memory.received + 1 }) } },
}));

const inbox = actorRef(InboxMachine, "main");

const Mailer = definition({ id: "HideDrain/Mailer", states: ["READY"], events: { Run: {} } });

const MailerMachine = machine(Mailer, ({ S }) => ({
  default: S.READY,
  on: {
    Run: {
      actions: Array.from({ length: LETTERS }, (_, n) => send(() => inbox, Inbox.E.Deliver({ n }))),
    },
  },
}));

const mailer = actorRef(MailerMachine, "news");

describe("a hide serves owed mail before its capture (Host R1)", () => {
  it("Host R1: the batch a hide issues right after one turn sends a thousand letters holds the inbox that received them", async () => {
    // happy-dom's page has no lock manager: this one grants every request, as a lone tab's does.
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: {
        request: (name: string, _options: unknown, held: (lock: unknown) => Promise<void>) =>
          held({ name }),
      },
    });

    const batches: Array<ReadonlyArray<string>> = [];

    const noted = Layer.effect(
      Store,
      Effect.map(Effect.service(Store), (store) =>
        Store.of({
          ...store,
          write: (writes) => {
            batches.push(writes.map((w) => w.key));

            return store.write(writes);
          },
        }),
      ),
    ).pipe(Layer.provide(Fake.storage.layer()));

    const runtime = runtimeSetup({
      app: app({ id: "mail", machines: { inbox: InboxMachine, mailer: MailerMachine } }),
      services: noted,
      scope: "mail",
      persistence: { captureMs: 60_000 },
    }).construct();

    await Effect.runPromise(runtime.ready());
    runtime.ensureActor(inbox);
    runtime.ensureActor(mailer);
    await Effect.runPromise(Effect.yieldNow);
    const before = batches.length;

    // One turn owes a thousand letters to the inbox; the page hides in the same task.
    runtime.ensureActor(mailer).send(Mailer.E.Run());
    window.dispatchEvent(new Event("pagehide"));
    const hid = batches.slice(before)[0] ?? [];

    expect(hid.filter((k) => k.endsWith("HideDrain/Inbox/main"))).not.toEqual([]);
    await Effect.runPromise(runtime.dispose());
  });
});
