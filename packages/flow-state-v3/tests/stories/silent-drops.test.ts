import { describe, expect, it } from "vite-plus/test";
import { manifests } from "../../fixtures/index.ts";
import { compiledOf, Evidence } from "../../src/host/internals.ts";
import { switchedOn } from "../switches.ts";

// The Stories of the wrong ending for `UnhandledEvent` (CommandLine O5): an operation's ending
// that no state of its machine handles is dropped, leaving only an Unhandled record, so a list
// waits in LOADING forever or a card keeps a temperature it could not read. The walk's warning
// names each such event statically; these Stories make the event arrive. Once the fixtures handle
// what they send, no Story's run drops an internal event its machine handles nowhere.

const machines = new Map(
  manifests.flatMap((m) =>
    Object.values(m.app.machines).map((entry) => {
      const compiled = compiledOf("machine" in entry ? entry.machine : entry);

      return [compiled.id, compiled] as const;
    }),
  ),
);

// The Stories in which a fixture's unhandled ending arrives, each with that ending: a reading and a
// lookup that fail offline, a saved search's answer, and a workspace rename's answer.
const ARRIVES = {
  "home/card-offline": "Unread",
  "search/list-offline": "Failed",
  "search/saved-write-wins": "SavedOk",
  "session/rename-shown-at-once": "Renamed",
} as const satisfies Record<string, string>;

const stories = manifests.flatMap((m) => Object.values(m.stories));

// Each internal event a run's actors dropped that no state of their machine handles.
const dropped = async (story: (typeof stories)[number]) => {
  const run = await story.run();

  return run.evidence.flatMap((e) => {
    if (!Evidence.$is("Unhandled")(e)) return [];

    const compiled = machines.get(e.actor.machine);
    const internal = compiled?.events.get(e.event)?.public === false;

    // oxlint-disable-next-line flow-state/no-event-name-filter -- the rule is about every event of every fixture machine, so no one token names it
    return compiled !== undefined && internal && !compiled.handledTags.has(e.event)
      ? [`${story.id}: ${e.actor.machine} drops ${e.event}`]
      : [];
  });
};

describe("no fixture drops what it sends (CommandLine O5)", () => {
  it("CommandLine O5: a reading or lookup that fails offline, a saved search's answer and a rename's answer each reach a state that handles them", async () => {
    const arriving = stories.flatMap((story) =>
      Object.entries(ARRIVES).flatMap(([id, event]) => (story.id === id ? [{ story, event }] : [])),
    );

    const handled = await Promise.all(
      arriving.map(async ({ story, event }) => {
        const run = await story.run();

        // oxlint-disable-next-line flow-state/no-event-name-filter -- each Story's ending is named in the table above, across four machines
        const turned = run.evidence.some((e) => Evidence.$is("Turn")(e) && e.event === event);

        return [story.id, turned] as const;
      }),
    );

    expect(arriving.map(({ story }) => story.id).toSorted()).toEqual(
      Object.keys(ARRIVES).toSorted(),
    );
    expect((await Promise.all(arriving.map(({ story }) => dropped(story)))).flat()).toEqual([]);
    expect(handled.filter(([, turned]) => !turned)).toEqual([]);
  });

  it.skipIf(!switchedOn("FLOW_EVERY_STORY_CLI"))(
    "CommandLine O5: no fixture Story's run drops an internal event its machine handles in no state",
    async () => {
      const drops = [];

      for (const story of stories.filter((s) => !s.id.includes("stress")))
        drops.push(...(await dropped(story)));

      expect(drops).toEqual([]);
    },
  );
});
