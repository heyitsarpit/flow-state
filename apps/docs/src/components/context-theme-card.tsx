"use client";

import { Schema } from "effect";
import { useMemo, useState } from "react";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "flow-state";
import { FlowProvider, useActorByRef, useView } from "flow-state/react";
import { type CardCodeLine, CardShell, StateBox, useHydrated } from "./diagram-kit";

const Theme = definition({
  id: "DocsCard/Theme",
  states: ["LIGHT", "DARK"],
  events: { Toggle: {} },
  memory: {},
});

const ThemeMachine = machine(Theme, ({ S }) => ({
  default: S.LIGHT,
  states: {
    LIGHT: { on: { Toggle: S.DARK } },
    DARK: { on: { Toggle: S.LIGHT } },
  },
}));

const DepositButton = definition({
  id: "DocsCard/DepositButton",
  states: ["READY"],
  events: {},
  memory: {},
  context: {
    mode: Flow.context(Theme.state),
    isDark: Flow.context(Theme.S.DARK),
  },
});

const DepositButtonMachine = machine(DepositButton, ({ S }) => ({
  default: S.READY,
  states: { READY: {} },
}));

const BalanceBadge = definition({
  id: "DocsCard/BalanceBadge",
  states: ["READY"],
  events: {},
  memory: {},
  context: {
    mode: Flow.context(Theme.state),
    palette: Flow.context(Schema.String, {
      reads: { dark: Theme.S.DARK },
      select: ({ dark }) => (dark ? "chalkboard" : "paper"),
    }),
  },
});

const BalanceBadgeMachine = machine(BalanceBadge, ({ S }) => ({
  default: S.READY,
  states: { READY: {} },
}));

const themeRef = actorRef(ThemeMachine, "theme");
const buttonRef = actorRef(DepositButtonMachine, "button");
const badgeRef = actorRef(BalanceBadgeMachine, "badge");

const CODE_LINES: ReadonlyArray<CardCodeLine> = [
  {
    id: "decl",
    code: "context: { mode: Flow.context(Theme.state), isDark: Flow.context(Theme.S.DARK) }",
    tone: "mark",
  },
  {
    id: "wire",
    code: "button: { machine: DepositButtonMachine, context: { mode: themeRef, isDark: themeRef } }",
    tone: "ok",
  },
];

function ContextThemeStage({
  mode,
  isDark,
  palette,
}: {
  readonly mode: string;
  readonly isDark: boolean;
  readonly palette: string;
}) {
  return (
    <div style={{ display: "grid", gap: "0.75rem" }}>
      <StateBox
        name={`THEME · ${mode}`}
        active
        tone={isDark ? "mark" : "neutral"}
        meta="parent machine"
      />

      <div className="fs-context-children">
        <StateBox
          name="DEPOSIT BUTTON"
          active={isDark}
          tone={isDark ? "mark" : "neutral"}
          meta={`isDark = ${String(isDark)}`}
        />
        <StateBox
          name="BALANCE BADGE"
          active={isDark}
          tone={isDark ? "ok" : "neutral"}
          meta={`mode = ${mode} (${palette})`}
        />
      </div>
    </div>
  );
}

function LiveContextTheme({ onReset }: { readonly onReset: () => void }) {
  const themeActor = useActorByRef(themeRef, {});
  const buttonActor = useActorByRef(buttonRef, {});
  const badgeActor = useActorByRef(badgeRef, {});

  const themeState = useView(themeActor, (s) => s.state);
  const buttonCtx = useView(buttonActor, (s) => s.context);
  const badgeCtx = useView(badgeActor, (s) => s.context);

  const isDark = buttonCtx.isDark ?? themeState === "DARK";
  const mode = badgeCtx.mode ?? themeState;
  const palette = badgeCtx.palette ?? (isDark ? "chalkboard" : "paper");

  const caption = isDark
    ? "Theme switched to DARK — both child readers updated directly from context with zero local copies."
    : "Theme is LIGHT, so both child readers observe mode = LIGHT and isDark = false from context.";

  return (
    <CardShell
      label="Parent Theme machine updating two child context readers live"
      action={{
        label: "Toggle theme",
        onClick: () => themeActor.send(Theme.E.Toggle()),
      }}
      resetDisabled={!isDark}
      onReset={onReset}
      codeLines={CODE_LINES}
      activeCodeIds={isDark ? ["decl", "wire"] : ["decl"]}
      caption={caption}
    >
      <ContextThemeStage mode={mode} isDark={isDark} palette={palette} />
    </CardShell>
  );
}

function LiveContextHost() {
  const [version, setVersion] = useState(0);

  const setup = useMemo(
    () =>
      runtimeSetup({
        app: app({
          id: `docs-context-card-${version}`,
          machines: {
            theme: ThemeMachine,
            button: {
              machine: DepositButtonMachine,
              context: { mode: themeRef, isDark: themeRef },
            },
            badge: {
              machine: BalanceBadgeMachine,
              context: { mode: themeRef, palette: themeRef },
            },
          },
        }),
      }),
    [version],
  );

  return (
    <FlowProvider key={version} setup={setup}>
      <LiveContextTheme onReset={() => setVersion((v) => v + 1)} />
    </FlowProvider>
  );
}

export function ContextThemeCard() {
  const hydrated = useHydrated();

  if (!hydrated) {
    return (
      <CardShell
        label="Parent Theme machine updating two child context readers live"
        action={{ label: "Toggle theme", disabled: true, onClick: () => undefined }}
        resetDisabled
        onReset={() => undefined}
        codeLines={CODE_LINES}
        activeCodeIds={["decl"]}
        caption="Theme is LIGHT, so both child readers observe mode = LIGHT and isDark = false from context."
      >
        <ContextThemeStage mode="LIGHT" isDark={false} palette="paper" />
      </CardShell>
    );
  }

  return <LiveContextHost />;
}
