import { Context, Effect, Layer } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { mainInbox, newsletter, workspaceGrown } from "../../fixtures/session/app.ts";
import { Mailer } from "../../fixtures/session/machines/mailer.ts";
import { IdentityFake, WorkspaceFake } from "../../fixtures/session/server/layer.ts";
import { type Hiding, Host, platformOver, Store, testing } from "../../src/host/internals.ts";
import { Fake } from "../../src/host/testing/index.ts";

// Host R1: a hide serves the owed mail first, in its own call, then captures, so the batch a hide
// issues holds what that mail changed.

const services = Layer.provide(Layer.mergeAll(IdentityFake, WorkspaceFake), Fake.world);

describe("a hide serves owed mail before its capture (Host R1)", () => {
  it("Host R1: the batch a hide issues right after a newsletter's thousand messages holds the inbox that received them", () => {
    const tab = platformOver(new Map(), 1);
    const listeners = new Set<(why: Hiding) => void>();
    const page = { hidden: false };
    const batches: Array<ReadonlyArray<string>> = [];
    const store = Context.get(tab.platform, Store);
    const host = Context.get(tab.platform, Host);

    const platform = Context.add(
      Context.add(tab.platform, Host, {
        ...host,
        hidden: () => page.hidden,
        onHidden: (listener) => {
          listeners.add(listener);

          return () => void listeners.delete(listener);
        },
      }),
      Store,
      {
        ...store,
        write: (writes) => {
          batches.push(writes.map((w) => w.key));

          return store.write(writes);
        },
      },
    );

    const { runtime } = testing.build(
      { app: workspaceGrown, services, scope: "workspace", persistence: { captureMs: 60_000 } },
      platform,
    );

    Effect.runSync(runtime.ready());
    runtime.ensureActor(mainInbox);
    runtime.ensureActor(newsletter);
    tab.settle();
    const before = batches.length;

    // One turn owes a thousand messages to the inbox; the page hides in the same task.
    runtime.ensureActor(newsletter).send(Mailer.E.Run());
    page.hidden = true;

    for (const listener of listeners) listener("hidden");
    const hid = batches.slice(before)[0] ?? [];

    expect(hid.filter((k) => k.endsWith("Inbox/main"))).not.toEqual([]);
  });
});
