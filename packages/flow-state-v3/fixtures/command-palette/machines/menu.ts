import { Effect, Option, Schema } from "effect";
import { definition, deny, Flow, machine } from "../../../src/index.ts";
import { Entries, findCommand, ranked, shownCommands } from "../commands.ts";

/**
 * A command menu a view opens beside its editor: the commands, whether auto-highlight is on, how
 * long typed text waits before it clears and whether the view shows the menu at all are the
 * view's; what is typed, the highlight and the commands chosen a moment ago are the menu's own.
 */
export const Menu = definition({
  id: "Palette/Menu",
  states: ["READY"],
  events: {
    Typed: { text: Schema.String },
    Move: { by: Schema.Literals([-1, 1]) },
    Enter: {},
  },
  internalEvents: { Listed: {}, Hidden: {}, Cleared: {}, Faded: { command: Schema.String } },
  memory: {
    query: Flow.initial(Schema.String, ""),
    highlighted: Flow.initial(Schema.NullOr(Schema.String), null),
    recent: Flow.initial(Schema.Array(Schema.String), []),
  },
  props: {
    commands: Entries.pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
    autoHighlight: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(true))),
    clearAfterMs: Schema.Number.pipe(Schema.withDecodingDefaultKey(Effect.succeed(1000))),
    open: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(true))),
  },
  emits: { Chose: { command: Schema.String, label: Schema.String } },
  schedules: {
    clear: { restartOn: Schema.String, pausedBy: ["Hidden"] },
    flash: { key: { command: Schema.String } },
  },
});

type MenuMemory = typeof Menu.Memory.Type;

type MenuProps = typeof Menu.Props.Type;

// The enabled commands the menu shows for what is typed, best first.
const enabledOf = (props: MenuProps, memory: MenuMemory) =>
  shownCommands(ranked(props.commands, memory.query, null)).filter((c) => !c.disabled);

/**
 * The highlighted command: the one chosen while it is still shown and enabled, else the first
 * enabled one with auto-highlight on, else none (null).
 */
export const highlightIn = (props: MenuProps, memory: MenuMemory) => {
  const shown = enabledOf(props, memory);
  const chosen = Option.fromUndefinedOr(shown.find((c) => c.value === memory.highlighted));
  const first = props.autoHighlight ? Option.fromUndefinedOr(shown[0]) : Option.none();

  return Option.getOrNull(
    Option.map(
      Option.orElse(chosen, () => first),
      (c) => c.value,
    ),
  );
};

const movedBy = (props: MenuProps, memory: MenuMemory, by: -1 | 1) => {
  const shown = enabledOf(props, memory);
  const at = shown.findIndex((c) => c.value === highlightIn(props, memory));
  const fresh = by > 0 ? 0 : shown.length - 1;
  const next = at < 0 ? fresh : (at + by + shown.length) % shown.length;

  return shown[next]?.value ?? null;
};

const labelOf = (props: MenuProps, value: string) =>
  Option.match(findCommand(props.commands, value), { onNone: () => value, onSome: (c) => c.label });

/**
 * The menu: typing ranks the view's commands, Move walks the highlight, Enter chooses the
 * highlighted one and tells the view once, by value and label; the view decides what it does.
 * A new list from the view drops a highlight it no longer shows; hiding the menu clears what was
 * typed. Typed text clears after the view's wait, held while the menu is hidden and started over
 * by each keystroke or a new list. A command chosen a moment ago flashes while the view still
 * lists it.
 */
export const MenuMachine = machine(Menu, ({ S, E, P, emits }) => ({
  default: S.READY,
  states: {
    READY: {
      schedules: {
        clear: {
          schedule: ({ props }) => props.clearAfterMs,
          send: E.Cleared,
          armOn: [Flow.entry],
          restartOn: ({ memory, props }) => `${memory.query}|${String(props.commands.length)}`,
          paused: { Hidden: ({ props }) => !props.open },
        },
        flash: {
          keys: ({ memory, props }) =>
            memory.recent
              .filter((command) => Option.isSome(findCommand(props.commands, command)))
              .map((command) => ({ command })),
          schedule: "600 millis",
          send: E.Faded.from(({ key }) => ({ command: key.command })),
        },
      },
    },
  },
  onProps: [
    P.commands.change({ event: E.Listed }),
    P.open.change({ when: (now) => !now, event: E.Hidden }),
  ],
  on: {
    Typed: { updateMemory: ({ event }) => ({ query: event.text, highlighted: null }) },
    Move: {
      guard: [({ memory, props }) => enabledOf(props, memory).length > 0 || deny("NothingShown")],
      updateMemory: ({ memory, props, event }) => ({
        highlighted: movedBy(props, memory, event.by),
      }),
    },
    Enter: {
      guard: [
        ({ memory, props }) => highlightIn(props, memory) !== null || deny("NothingHighlighted"),
      ],
      updateMemory: ({ memory, props }) => ({
        query: "",
        highlighted: null,
        recent: [...memory.recent, highlightIn(props, memory) ?? ""],
      }),
      emit: [
        emits.Chose.from(({ memory, props }) => {
          const command = highlightIn(props, memory) ?? "";

          return { command, label: labelOf(props, command) };
        }),
      ],
    },
    Listed: {
      updateMemory: ({ memory, props }) => ({
        highlighted: enabledOf(props, memory).some((c) => c.value === memory.highlighted)
          ? memory.highlighted
          : null,
      }),
    },
    Hidden: { updateMemory: () => ({ query: "", highlighted: null }) },
    Cleared: { updateMemory: () => ({ query: "" }) },
    Faded: {
      updateMemory: ({ memory, event }) => ({
        recent: memory.recent.filter((c) => c !== event.command),
      }),
    },
  },
}));
