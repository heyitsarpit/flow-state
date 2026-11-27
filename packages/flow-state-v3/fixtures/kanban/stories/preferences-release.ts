import { Layer, Schema } from "effect";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { Fake, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "../../../src/index.ts";
import { WorkspaceLive } from "../adapters/workspace.ts";
import { Preferences } from "../machines/preferences.ts";
import { WorkspaceFake } from "../server/workspace.ts";
import { preferences } from "../ui-app.ts";
import { toasterStory } from "./toaster.ts";

/**
 * The member's preferences in a second release: how many toasts show comes first, how long a
 * toast shows is now counted in seconds under a new name, and reduced motion is new.
 */
export const EditedPreferences = definition({
  id: "Kanban/Preferences",
  persist: true,
  states: ["READY"],
  events: { SetToasts: { seconds: Schema.Number, visible: Schema.Number }, ReduceMotion: {} },
  memory: {
    visibleToasts: Flow.initial(Schema.Number, 3),
    toastSeconds: Flow.initial(Schema.Number, 5),
    reducedMotion: Flow.initial(Schema.Boolean, false),
  },
});

/**
 * The second release's preferences: toasts set in seconds, and motion reduced.
 */
export const EditedPreferencesMachine = machine(EditedPreferences, ({ S }) => ({
  default: S.READY,
  on: {
    SetToasts: {
      updateMemory: ({ event }) => ({ toastSeconds: event.seconds, visibleToasts: event.visible }),
    },
    ReduceMotion: { updateMemory: () => ({ reducedMotion: true }) },
  },
}));

/**
 * This device's preferences under the second release.
 */
export const editedPreferences = actorRef(EditedPreferencesMachine, "main");

const editedSetup = runtimeSetup({
  app: app({ id: "kanban", machines: { preferences: EditedPreferencesMachine } }),
  services: Layer.merge(WorkspaceLive("https://workspace.example"), layerIndexedDb()),
  scope: "kanban",
  persistence: { captureMs: 0 },
});

/**
 * The first release saves eight-second toasts, two at once.
 */
export const preferencesSaved = toasterStory("kanban/preferences-saved")
  .send(preferences, Preferences.E.SetToasts({ showFor: 8000, visible: 2 }))
  .checkpoint("saved");

/**
 * The second release over the store the first left: the preferences as they restore, then motion
 * reduced.
 */
export const preferencesEditedOver = (stored: ReadonlyMap<string, string>) =>
  Story.app(editedSetup, { id: "kanban/preferences-edited", fixtures: [WorkspaceFake], runRules })
    .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
    .reload({ reattach: false })
    .ensure(editedPreferences)
    .checkpoint("restored")
    .send(editedPreferences, EditedPreferences.E.ReduceMotion())
    .checkpoint("reduced");
