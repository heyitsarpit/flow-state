"use client";

import { Schema } from "effect";
import { useId, useMemo } from "react";
import { actorRef, app, definition, deny, Flow, machine, runtimeSetup } from "flow-state";
import { FlowProvider, useActorByRef, useView } from "flow-state/react";
import {
  type CodeLine,
  CodeStrip,
  DiagramBox,
  DiagramCard,
  DiagramLegend,
  EventButton,
  SignalEdge,
  StateTile,
  SvgMarkers,
  useHydrated,
} from "./diagram-kit";

const Theme = definition({
  id: "DocsDemo/Theme",
  states: ["AUTO", "LIGHT", "DARK"],
  events: {
    Choose: { mode: Schema.Literals(["auto", "light", "dark"]) },
    SystemChanged: { system: Schema.Literals(["light", "dark"]) },
  },
  memory: { system: Flow.initial(Schema.Literals(["light", "dark"]), "light") },
});

const ThemeMachine = machine(Theme, ({ S }) => ({
  default: S.AUTO,
  on: {
    Choose: [
      { guard: [({ event }) => event.mode === "light" || deny("NotLight")], target: S.LIGHT },
      { guard: [({ event }) => event.mode === "dark" || deny("NotDark")], target: S.DARK },
      { target: S.AUTO },
    ],
    SystemChanged: { updateMemory: ({ event }) => ({ system: event.system }) },
  },
  states: { AUTO: {}, LIGHT: {}, DARK: {} },
}));

const Deposit = definition({
  id: "DocsDemo/ThemeDeposit",
  states: ["READY"],
  events: {},
  memory: {},
  context: {
    mode: Flow.context(Theme.state),
    isDark: Flow.context(Schema.Boolean, {
      reads: { state: Theme.state, system: Theme.M.system },
      select: ({ state, system }) => state === "DARK" || (state === "AUTO" && system === "dark"),
    }),
  },
});

const DepositMachine = machine(Deposit, ({ S }) => ({
  default: S.READY,
  states: { READY: {} },
}));

const themeRef = actorRef(ThemeMachine, "main");
const depositRef = actorRef(DepositMachine, "main");

const themeApp = app({
  id: "docs-theme-context",
  machines: {
    theme: ThemeMachine,
    deposit: { machine: DepositMachine, context: { mode: themeRef, isDark: themeRef } },
  },
});

const CODE_LINES: ReadonlyArray<CodeLine> = [
  { id: "def", code: "const Deposit = definition({ id: 'Bank/Deposit', context: {" },
  {
    id: "mode",
    code: "  mode: Flow.context(Theme.state),",
    tone: "mark",
    note: "tracks parent state",
  },
  {
    id: "isDark",
    code: "  isDark: Flow.context(Schema.Boolean, {",
    tone: "ok",
    note: "derived in runtime",
  },
  { id: "reads", code: "    reads: { state: Theme.state, system: Theme.M.system }," },
  {
    id: "select",
    code: '    select: ({ state, system }) => state === "DARK" || (state === "AUTO" && system === "dark"),',
    tone: "mark",
    note: "updates child snapshot automatically",
  },
  {
    id: "wire",
    code: "  deposit: { machine: DepositMachine, context: { mode: themeRef, isDark: themeRef } }",
  },
];

type ShellProps = {
  readonly uid: string;
  readonly mode: string;
  readonly system: "light" | "dark";
  readonly childMode: string;
  readonly isDark: boolean;
  readonly onChoose: (mode: "auto" | "light" | "dark") => void;
  readonly onToggleSystem: () => void;
};

function ThemeContextShell({
  uid,
  mode,
  system,
  childMode,
  isDark,
  onChoose,
  onToggleSystem,
}: ShellProps) {
  const nextSystem = system === "light" ? "dark" : "light";
  const activeLines = mode === "AUTO" ? ["mode", "isDark", "select"] : ["mode", "isDark"];

  const previewBg = isDark ? "oklch(0.255 0.022 165)" : "hsl(72 18% 93%)";
  const previewDeep = isDark ? "oklch(0.225 0.02 165)" : "hsl(72 16% 89.5%)";
  const previewInk = isDark ? "oklch(0.93 0.012 100)" : "hsl(150 10% 17%)";
  const previewMuted = isDark ? "oklch(0.72 0.015 120)" : "hsl(150 8% 35%)";
  const previewMark = isDark ? "oklch(0.89 0.12 95)" : "oklch(0.47 0.13 252)";
  const previewRule = isDark ? "oklch(0.36 0.02 165)" : "hsl(150 8% 76%)";

  return (
    <DiagramCard
      status={isDark ? "running" : "done"}
      title="Machine Hierarchy · Flow.context"
      summary={`Theme is ${mode} (OS ${system}) → Deposit reads mode="${childMode}" and isDark=${String(isDark)}.`}
      controls={
        <>
          <div className="fs-kcard-row">
            <span className="fs-control-label">Send to Theme:</span>
            {(["auto", "light", "dark"] as const).map((option) => (
              <EventButton
                key={option}
                label={`Choose("${option}")`}
                active={mode === option.toUpperCase()}
                onClick={() => onChoose(option)}
              />
            ))}
          </div>
          <div className="fs-kcard-row">
            <span className="fs-control-label">OS preference:</span>
            <EventButton label={`SystemChanged("${nextSystem}")`} onClick={onToggleSystem} />
          </div>
        </>
      }
      code={<CodeStrip title="Deposit + Flow.context" lines={CODE_LINES} activeIds={activeLines} />}
      caption={
        <>
          <b>Try it:</b> switch <code>Theme</code> between <code>AUTO</code>, <code>LIGHT</code>,
          and <code>DARK</code>, then toggle <code>SystemChanged</code>. Only in <code>AUTO</code>{" "}
          does the OS preference flip <code>context.isDark</code> — with zero duplicated state in
          the child.
        </>
      }
    >
      <div className="fs-tile-grid" style={{ marginBottom: "0.85rem" }}>
        <StateTile
          kicker="ThemeMachine.state"
          value={mode}
          tone="mark"
          sub={`memory.system: "${system}"`}
        />
        <StateTile
          kicker="Deposit.context"
          value={`isDark = ${String(isDark)}`}
          tone={isDark ? "mark" : "ok"}
          sub={`context.mode: "${childMode}"`}
        />
      </div>

      <DiagramLegend />

      <svg
        viewBox="0 0 660 124"
        width="100%"
        role="img"
        aria-label="Parent Theme machine propagating mode and derived isDark context to child Deposit machine"
      >
        <SvgMarkers uid={uid} />
        <DiagramBox
          x={145}
          y={6}
          width={370}
          height={54}
          kicker="Parent · ThemeMachine"
          title={`state: ${mode}  |  system: "${system}"`}
          tone="mark"
        />
        <SignalEdge
          uid={uid}
          d="M 245 60 L 245 112"
          active
          pulse
          label={`mode = "${childMode}"`}
          labelX={176}
          labelY={90}
        />
        <SignalEdge
          uid={uid}
          d="M 415 60 L 415 112"
          tone={isDark ? "mark" : "ok"}
          active
          pulse
          label={`isDark = ${String(isDark)}`}
          labelX={492}
          labelY={90}
        />
      </svg>

      {/* Live Paper vs Chalkboard Child Preview */}
      <div
        style={{
          marginTop: "0.2rem",
          border: `1.5px solid ${previewMark}`,
          background: previewBg,
          color: previewInk,
          padding: "0.9rem 1rem",
          transition: "background-color 180ms ease, color 180ms ease, border-color 180ms ease",
        }}
      >
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "0.5rem",
            paddingBottom: "0.55rem",
            marginBottom: "0.65rem",
            borderBottom: `1px solid ${previewRule}`,
          }}
        >
          <span
            style={{
              fontFamily: "var(--fs-mono)",
              fontSize: "0.68rem",
              letterSpacing: "0.05em",
              textTransform: "uppercase",
              color: previewMuted,
            }}
          >
            Child Preview · DepositMachine (reads context)
          </span>
          <span
            style={{
              padding: "0.15rem 0.45rem",
              border: `1px solid ${previewMark}`,
              background: previewDeep,
              color: previewMark,
              fontFamily: "var(--fs-mono)",
              fontSize: "0.7rem",
              fontWeight: 700,
            }}
          >
            {isDark ? "Chalkboard (dark)" : "Paper (light)"}
          </span>
        </div>

        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "0.75rem",
          }}
        >
          <div>
            <div style={{ fontFamily: "var(--fs-serif)", fontSize: "1.05rem", fontWeight: 600 }}>
              Deposit $5.00
            </div>
            <div
              style={{
                fontFamily: "var(--fs-mono)",
                fontSize: "0.74rem",
                color: previewMuted,
                marginTop: "0.15rem",
              }}
            >
              select(&#123; state: &quot;{childMode}&quot;, system: &quot;{system}&quot; &#125;) →{" "}
              {String(isDark)}
            </div>
          </div>
          <span
            style={{
              padding: "0.4rem 0.75rem",
              background: previewMark,
              color: previewBg,
              fontFamily: "var(--fs-mono)",
              fontSize: "0.76rem",
              fontWeight: 700,
            }}
          >
            Confirm transfer
          </span>
        </div>
      </div>
    </DiagramCard>
  );
}

function LiveThemeContextDemo({ uid }: { readonly uid: string }) {
  const themeActor = useActorByRef(themeRef, {});
  const depositActor = useActorByRef(depositRef, {});
  const themeSnap = useView(themeActor, (s) => ({ state: s.state, system: s.memory.system }));
  const depositSnap = useView(depositActor, (s) => s.context);

  const childMode = depositSnap.mode ?? themeSnap.state;

  const isDark =
    depositSnap.isDark ??
    (themeSnap.state === "DARK" || (themeSnap.state === "AUTO" && themeSnap.system === "dark"));

  return (
    <ThemeContextShell
      uid={uid}
      mode={themeSnap.state}
      system={themeSnap.system}
      childMode={childMode}
      isDark={isDark}
      onChoose={(nextMode) => themeActor.send(Theme.E.Choose({ mode: nextMode }))}
      onToggleSystem={() =>
        themeActor.send(
          Theme.E.SystemChanged({ system: themeSnap.system === "light" ? "dark" : "light" }),
        )
      }
    />
  );
}

function LiveThemeHost({ uid }: { readonly uid: string }) {
  const setup = useMemo(() => runtimeSetup({ app: themeApp }), []);

  return (
    <FlowProvider setup={setup}>
      <LiveThemeContextDemo uid={uid} />
    </FlowProvider>
  );
}

export function ThemeContextDemo() {
  const uid = useId().replaceAll(":", "");
  const hydrated = useHydrated();

  if (!hydrated) {
    return (
      <ThemeContextShell
        uid={uid}
        mode="AUTO"
        system="light"
        childMode="AUTO"
        isDark={false}
        onChoose={() => undefined}
        onToggleSystem={() => undefined}
      />
    );
  }

  return <LiveThemeHost uid={uid} />;
}
