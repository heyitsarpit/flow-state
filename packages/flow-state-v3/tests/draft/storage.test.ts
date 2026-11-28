import { Effect, Layer, Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { documentApp, plan } from "../../fixtures/draft/app.ts";
import { Document } from "../../fixtures/draft/machines/document.ts";
import { DocsFake, ImagesFake } from "../../fixtures/draft/server/layer.ts";
import { Store } from "../../src/host/persistence.ts";
import { Fake } from "../../src/host/testing/index.ts";
import { runtimeSetup } from "../../src/index.ts";
import { waitUntil } from "../react/dom.ts";
import { saveQuota } from "../../fixtures/draft/stories/storage.ts";

// The draft editor's storage failures (Persistence O3, O6; Host R19): a full store never throws into the
// editor and never loses the text it holds.

describe("a full store and the editor (Persistence O3, O6)", () => {
  it("Persistence O6 (Story of the wrong ending): a save refused for quota is not sent, the editor keeps its text and says so; the next edit is saved", async () => {
    const run = await saveQuota.run();
    const full = run.checkpoints.full.read(plan);

    // Wrong ending: the text gone from the editor, or a save sent unsaved.
    expect(full?.memory.body).toBe("second draft");
    expect(full?.memory.notice.startsWith("not saved")).toBe(true);
    expect(run.checkpoints.saved.read(plan)?.memory.notice).toBe("saved");
  });
});

describe("a store whose write dies never throws into the editor (Persistence O3, O6; Host R19)", () => {
  it("Persistence O6: every write of the store dies; the edit's save is not sent, the editor keeps its text and says so, and the Runtime stays open", async () => {
    const dying = Layer.effect(
      Store,
      Effect.map(Effect.service(Store), (inner) =>
        Store.of({
          load: inner.load,
          write: () => Effect.die(new Error("the disk is gone")),
          clear: inner.clear,
        }),
      ),
    ).pipe(Layer.provide(Fake.storage.layer()));

    const runtime = runtimeSetup({
      app: documentApp,
      scope: "dying",
      persistence: { captureMs: 0 },
      services: Layer.merge(Layer.provide(Layer.merge(DocsFake, ImagesFake), Fake.world), dying),
    }).construct();

    await Effect.runPromise(runtime.ready());

    try {
      const document = runtime.ensureActor(plan);

      document.send(Document.E.Open());
      await waitUntil(() => Option.exists(document.getSnapshot(), (s) => s.state !== "LOADING"));
      document.send(Document.E.Edit({ body: "second draft" }));
      await waitUntil(() =>
        Option.exists(document.getSnapshot(), (s) => s.memory.notice.startsWith("not saved")),
      );

      const shown = Option.getOrUndefined(document.getSnapshot());

      expect(shown?.memory.body).toBe("second draft");
      expect(shown?.memory.notice.startsWith("not saved")).toBe(true);
      expect(shown?.lifecycle).toBe("active");
    } finally {
      await Effect.runPromise(runtime.dispose());
    }
  });
});
