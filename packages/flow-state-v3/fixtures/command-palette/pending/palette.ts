import { Option, Schema } from "effect";
import { definition, deny, Flow, machine } from "../../../src/index.ts";
import {
  type Command,
  Entries,
  findCommand,
  pageOf,
  ranked,
  Scores,
  shownCommands,
} from "../machines/commands.ts";
import { runCommand } from "../operations/writes.ts";

// One open page and the text the field held when it opened, which Back gives back.
const Frame = Schema.Struct({ page: Schema.String, query: Schema.String });

export const Palette = definition({
  id: "Palette/Palette",
  persist: true,
  states: ["READY"],
  events: {
    Configure: { commands: Entries, autoHighlight: Schema.Boolean, scores: Scores },
    Typed: { text: Schema.String },
    Highlight: { key: Schema.String },
    Move: { by: Schema.Literals([-1, 1]) },
    Run: { key: Schema.String },
    Enter: {},
    Back: {},
    Escape: {},
  },
  internalEvents: {
    Ran: {},
    RunFailed: { command: Schema.String, reason: Schema.String },
    Unsure: Flow.uncertain({}),
  },
  memory: {
    commands: Flow.initial(Entries, []),
    autoHighlight: Flow.initial(Schema.Boolean, true),
    scores: Flow.initial(Scores, null),
    query: Flow.initial(Schema.String, ""),
    frames: Flow.initial(Schema.Array(Frame), []),
    highlighted: Flow.initial(Schema.NullOr(Schema.String), null),
    errors: Flow.initial(Schema.Record(Schema.String, Schema.String), {}),
  },
  operations: ({ E }) => ({
    run: runCommand.outcomes({
      success: E.Ran,
      failure: {
        CommandFailed: E.RunFailed.from((e) => ({
          command: e.command,
          reason: e.reason,
        })),
      },
      unknown: E.Unsure,
    }),
  }),
  emits: { CommandRan: { command: Schema.String } },
});

/**
 * A palette's memory, as its views read it.
 */
export type PaletteMemory = typeof Palette.Memory.Type;

/**
 * The entries the palette shows: the open page's, ranked by the query.
 */
export const resultsOf = (memory: PaletteMemory) =>
  ranked(
    Option.getOrElse(
      pageOf(
        memory.commands,
        memory.frames.map((f) => f.page),
      ),
      () => [],
    ),
    memory.query,
    memory.scores,
  );

const enabledOf = (memory: PaletteMemory) =>
  shownCommands(resultsOf(memory)).filter((c) => !c.disabled);

const highlighted = (memory: PaletteMemory) => {
  const shown = enabledOf(memory);
  const chosen = Option.fromUndefinedOr(shown.find((c) => c.value === memory.highlighted));
  const first = memory.autoHighlight ? Option.fromUndefinedOr(shown[0]) : Option.none();

  return Option.map(
    Option.orElse(chosen, () => first),
    (c) => c.value,
  );
};

/**
 * The highlighted command: the one chosen while it is still shown and enabled; otherwise the
 * first enabled one, or none (null) without auto-highlight.
 */
export const highlightOf = (memory: PaletteMemory) => Option.getOrNull(highlighted(memory));

const movedBy = (memory: PaletteMemory, by: -1 | 1) => {
  const shown = enabledOf(memory);
  const at = shown.findIndex((c) => c.value === highlightOf(memory));
  const fresh = by > 0 ? 0 : shown.length - 1;
  const next = at < 0 ? fresh : (at + by + shown.length) % shown.length;

  return shown[next]?.value ?? null;
};

const opened = (memory: PaletteMemory, page: string) => ({
  frames: [...memory.frames, { page, query: memory.query }],
  query: "",
  highlighted: null,
});

const closed = (memory: PaletteMemory) => ({
  frames: memory.frames.slice(0, -1),
  query: memory.frames.at(-1)?.query ?? "",
  highlighted: null,
});

const withoutKey = (errors: Readonly<Record<string, string>>, key: string) =>
  Object.fromEntries(Object.entries(errors).filter(([k]) => k !== key));

// The command a key names in the palette's commands; none for no key.
const commandOf = (memory: PaletteMemory, key: Option.Option<string>) =>
  Option.flatMap(key, (k) => findCommand(memory.commands, k));

const known = (memory: PaletteMemory, key: Option.Option<string>) =>
  Option.isSome(commandOf(memory, key)) || deny("Unknown");

const enabled = (memory: PaletteMemory, key: Option.Option<string>) =>
  !Option.exists(commandOf(memory, key), (c) => c.disabled) || deny("Disabled");

const hasPage = (memory: PaletteMemory, key: Option.Option<string>) =>
  Option.exists(commandOf(memory, key), (c) => c.items.length > 0) || deny("NoPage");

/**
 * A command palette: typing ranks the commands and highlights the best match; Run or Enter runs a
 * command, or opens its page when it has sub-commands; Back and Escape step back; each command
 * runs on its own keyed write, so a running command cannot run again while others can, a failed
 * one keeps its reason until it runs again, and an unknown one may be run once more. Starting a
 * command tells the page once which, so it can close the palette and give focus back, whatever
 * the command's answer turns out to be; opening a page, a retry or a refused run tells it nothing.
 */
export const PaletteMachine = machine(Palette, ({ S, O, emits }) => ({
  default: S.READY,
  on: {
    Ran: {},
    Unsure: {},
    RunFailed: {
      updateMemory: ({ memory, event }) => ({
        errors: { ...memory.errors, [event.command]: event.reason },
      }),
    },
  },
  states: {
    READY: {
      on: {
        Configure: {
          updateMemory: ({ event }) => ({
            commands: event.commands,
            autoHighlight: event.autoHighlight,
            scores: event.scores,
          }),
        },
        Typed: { updateMemory: ({ event }) => ({ query: event.text, highlighted: null }) },
        Highlight: {
          guard: [
            ({ memory, event }) =>
              enabledOf(memory).some((c: Command) => c.value === event.key) || deny("NotShown"),
          ],
          updateMemory: ({ event }) => ({ highlighted: event.key }),
        },
        Move: {
          guard: [({ memory }) => enabledOf(memory).length > 0 || deny("NothingShown")],
          updateMemory: ({ memory, event }) => ({ highlighted: movedBy(memory, event.by) }),
        },
        Run: [
          {
            guard: [
              ({ memory, event }) => known(memory, Option.some(event.key)),
              ({ memory, event }) => enabled(memory, Option.some(event.key)),
              ({ memory, event }) => hasPage(memory, Option.some(event.key)),
            ],
            updateMemory: ({ memory, event }) => opened(memory, event.key),
          },
          {
            guard: [
              ({ memory, event }) => known(memory, Option.some(event.key)),
              ({ memory, event }) => enabled(memory, Option.some(event.key)),
              O.run.idle(({ event }) => ({ command: event.key })),
            ],
            updateMemory: ({ memory, event }) => ({
              errors: withoutKey(memory.errors, event.key),
            }),
            actions: [O.run.commit(({ event }) => ({ command: event.key }))],
            emit: [emits.CommandRan.from(({ event }) => ({ command: event.key }))],
          },
          {
            guard: [
              ({ memory, event }) => known(memory, Option.some(event.key)),
              ({ memory, event }) => enabled(memory, Option.some(event.key)),
              O.run.retryable(({ event }) => ({ command: event.key }), { times: 1 }),
            ],
            actions: [O.run.retry(({ event }) => ({ command: event.key }))],
          },
        ],
        Enter: [
          {
            guard: [
              ({ memory }) => known(memory, highlighted(memory)),
              ({ memory }) => enabled(memory, highlighted(memory)),
              ({ memory }) => hasPage(memory, highlighted(memory)),
            ],
            updateMemory: ({ memory }) => opened(memory, highlightOf(memory) ?? ""),
          },
          {
            guard: [
              ({ memory }) => known(memory, highlighted(memory)),
              ({ memory }) => enabled(memory, highlighted(memory)),
              O.run.idle(({ memory }) => ({ command: highlightOf(memory) ?? "" })),
            ],
            updateMemory: ({ memory }) => ({
              errors: withoutKey(memory.errors, highlightOf(memory) ?? ""),
            }),
            actions: [O.run.commit(({ memory }) => ({ command: highlightOf(memory) ?? "" }))],
            emit: [emits.CommandRan.from(({ memory }) => ({ command: highlightOf(memory) ?? "" }))],
          },
          {
            guard: [
              ({ memory }) => known(memory, highlighted(memory)),
              ({ memory }) => enabled(memory, highlighted(memory)),
              O.run.retryable(({ memory }) => ({ command: highlightOf(memory) ?? "" }), {
                times: 1,
              }),
            ],
            actions: [O.run.retry(({ memory }) => ({ command: highlightOf(memory) ?? "" }))],
          },
        ],
        Back: {
          guard: [
            ({ memory }) => memory.query === "" || deny("NotEmpty"),
            ({ memory }) => memory.frames.length > 0 || deny("TopPage"),
          ],
          updateMemory: ({ memory }) => closed(memory),
        },
        Escape: [
          {
            guard: [({ memory }) => memory.query !== "" || deny("Empty")],
            updateMemory: () => ({ query: "", highlighted: null }),
          },
          {
            guard: [({ memory }) => memory.frames.length > 0 || deny("TopPage")],
            updateMemory: ({ memory }) => closed(memory),
          },
        ],
      },
    },
  },
}));
