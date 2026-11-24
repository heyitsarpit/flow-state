import { Schema } from "effect";
import { deny, Flow, trait } from "../../../src/index.ts";

/**
 * A note for the desk on one add-on, written for the level chosen and saved a minute after each
 * write: changed or left, it hands its text back to its add-on.
 */
export const AddonNote = trait(
  {
    id: "Wizard/AddonNote",
    hostEvents: { Write: { text: Schema.String } },
    internalEvents: { Save: {} },
    callbacks: { onCleared: Flow.callback({ text: Schema.String }) },
    memory: {
      text: Flow.initial(Schema.String, ""),
      saved: Flow.initial(Schema.String, ""),
      saves: Flow.initial(Schema.Number, 0),
    },
    schedules: { save: {} },
  },
  ({ E, callbacks }) => ({
    schedules: { save: { schedule: "1 minute", send: E.Save, armOn: [E.Write] } },
    on: {
      Write: { updateMemory: ({ event }) => ({ text: event.text }) },
      Save: { updateMemory: ({ memory }) => ({ saved: memory.text, saves: memory.saves + 1 }) },
    },
    whenAbandoned: [callbacks.onCleared.from(({ memory }) => ({ text: memory.text }))],
  }),
);

/**
 * One add-on to a quote's cover, placed once per add-on chosen: its level and a note for the desk.
 * A level or note for this add-on is taken, or both at once; anything for another passes it by.
 * The note starts again whenever the level changes, keeping the last one's text, so a note written
 * with a new level goes to the note of the level before. An add-on removed or left before
 * the quote moves on hands its level back to the quote, so the next visit starts from it.
 */
export const Addon = trait(
  {
    id: "Wizard/Addon",
    hostEvents: {
      Level: { addon: Schema.String, level: Schema.String },
      Note: { addon: Schema.String, text: Schema.String },
      Choose: { addon: Schema.String, level: Schema.String, text: Schema.String },
    },
    callbacks: { onDraft: Flow.callback({ addon: Schema.String, level: Schema.String }) },
    memory: {
      id: Flow.input(Schema.String),
      level: Flow.input(Schema.String),
      lastNote: Flow.initial(Schema.String, ""),
    },
    traits: { note: AddonNote.resetOn(Schema.String) },
  },
  ({ E, callbacks }) => ({
    traits: {
      note: {
        resetOn: ({ memory }) => memory.level,
        callbacks: { onCleared: { updateMemory: ({ payload }) => ({ lastNote: payload.text }) } },
      },
    },
    on: {
      Level: [
        {
          guard: [({ event, memory }) => event.addon === memory.id || deny("OtherAddon")],
          updateMemory: ({ event }) => ({ level: event.level }),
        },
        {},
      ],
      Choose: [
        {
          guard: [({ event, memory }) => event.addon === memory.id || deny("OtherAddon")],
          updateMemory: ({ event }) => ({ level: event.level }),
          raise: [E.note.Write.from(({ event }) => ({ text: event.text }))],
        },
        {},
      ],
      Note: [
        {
          guard: [({ event, memory }) => event.addon === memory.id || deny("OtherAddon")],
          raise: [E.note.Write.from(({ event }) => ({ text: event.text }))],
        },
        {},
      ],
    },
    whenAbandoned: [
      callbacks.onDraft.from(({ memory }) => ({ addon: memory.id, level: memory.level })),
    ],
  }),
);
