import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { composerStory, savedWriting } from "../../fixtures/chat/stories/fragments.ts";
import { general, me } from "../../fixtures/chat/grown-app.ts";
import { Fake } from "../../src/host/testing/index.ts";
import { played } from "../rules/played.ts";

const WORK = 'work/Chat/Thread/{"thread":"general"}';
const SUBJECT = "composer/uploads[photo]";
const GARBLED = "composer/uploads[photo";

// The store the saved composer left, with its upload's subject garbled wherever the work record
// names it.
const garbledStore = (stored: ReadonlyMap<string, string>) =>
  [...stored].map(([key, text]) =>
    key === WORK ? ([key, text.replaceAll(`"${SUBJECT}"`, `"${GARBLED}"`)] as const) : [key, text],
  );

// The app booted over a store, then the thread ensured.
const booted = (id: string, store: ReadonlyArray<readonly [string, string]>) =>
  played(
    composerStory(id)
      .world(...store.map(([key, text]) => Fake.storage.put(key, text)))
      .reload()
      .ensure(me)
      .ensure(general)
      .checkpoint("booted"),
  );

// The boot's reports for the thread's work record.
const workReports = (run: Awaited<ReturnType<typeof booted>>) =>
  run.evidence.flatMap((e) =>
    e._tag === "Reported" && Option.contains(e.record, WORK) ? [`${e.code}: ${e.reason}`] : [],
  );

// The upload endings the boot delivered, anywhere.
const uploadsHeard = (run: Awaited<ReturnType<typeof booted>>) =>
  run.evidence.flatMap((e) =>
    e._tag === "Delivered" && e.operation.endsWith("upload") ? [e.event] : [],
  );

describe("a saved subject that fails to parse (Restore R3; Records R11)", () => {
  it("Records R11: a lane under a subject no address text spells is refused as unreadable, reported, and nothing of it reaches the root", async () => {
    const saved = await played(savedWriting);
    const store = garbledStore(saved.checkpoints.saved.records.stored);

    expect(store.some(([key, text]) => key === WORK && text.includes(GARBLED))).toBe(true);

    const run = await booted("chat/garbled-lane-subject", store);

    expect(workReports(run)).toEqual([
      `ObligationCarried: 1 carried: subject ${GARBLED} (Unread)`,
    ]);
    expect(uploadsHeard(run)).toEqual([]);
    expect(run.checkpoints.booted.records.stored.get(WORK)).toContain(`"${GARBLED}"`);
  });
});
