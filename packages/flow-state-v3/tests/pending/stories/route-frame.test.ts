import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { showThenWait } from "../../../fixtures/kanban/pending/story-words.ts";
import * as React from "react";
import { toaster } from "../../../fixtures/kanban/ui-app.ts";
import { StoryFrame } from "../../../src/host/testing/index.ts";
import { useActorByRef, useView } from "../../../src/react/index.ts";
import { loose } from "../../../src/test/loose.ts";
import { renderInDom } from "../../react/dom.ts";
import { played } from "../../rules/played.ts";

// The testing route's built declarations and StoryFrame (Stories R15, R27; Package O1).

const declarations = () =>
  readFileSync(new URL("../../../dist/host/testing/index.d.mts", import.meta.url), "utf8");

describe("the flow-state/testing route (Stories R15)", () => {
  it("Stories R15: the built route declares Story, Fake, propertyTest, StoryFrame and the named errors", () => {
    const text = declarations();

    for (const name of [
      "Story",
      "Fake",
      "propertyTest",
      "StoryFrame",
      "StoryInvalidCommand",
      "StoryFakeError",
      "SubjectAbsent",
      "AmbiguousRead",
      "InvalidDuration",
      "DuplicateFixture",
    ])
      expect(text).toContain(name);
  });
});

describe("StoryFrame (Stories R27, I32)", () => {
  it("Stories R27: a frame renders the app's own component with the snapshot the frame holds, adding no evidence (wrong ending: the step-end snapshot, or a live start)", async () => {
    const run = await played(showThenWait());
    const shown = run.frames.find((f) => f.read(toaster)?.memory.toasts.length === 1);
    const before = run.evidence.length;

    const Probe = () => {
      const handle = useActorByRef(toaster, {});
      const ids = useView(handle, (s) => s.memory.toasts.map((t) => t.id).join(","));

      return React.createElement("span", { "data-toasts": ids }, ids);
    };

    expect(shown).toBeDefined();

    const view = await renderInDom(
      React.createElement(
        StoryFrame,
        loose({ frame: shown, children: React.createElement(Probe) }),
      ),
    );

    try {
      expect(view.container.querySelector("[data-toasts]")?.textContent).toBe("a");
      expect(run.evidence.length).toBe(before);
    } finally {
      await view.unmount();
    }
  });
});
