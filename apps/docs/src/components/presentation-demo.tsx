"use client";

import { type ComponentProps, useEffect, useMemo, useRef, useState } from "react";
import { actorRef, app, definition, machine, runtimeSetup } from "flow-state";
import { FlowProvider, handle, useActorByRef, useView } from "flow-state/react";
import { type CodeLine, CodeStrip, DiagramCard, EventButton, useHydrated } from "./diagram-kit";

const Switch = definition({
  id: "DocsDemo/PresentationSwitch",
  states: ["OFF", "ON"],
  events: { Flip: {}, Reset: {} },
  memory: {},
});

const SwitchMachine = machine(Switch, ({ S }) => ({
  default: S.OFF,
  states: {
    OFF: { on: { Flip: S.ON } },
    ON: { on: { Flip: S.OFF, Reset: S.OFF } },
  },
}));

const switchRef = actorRef(SwitchMachine, "main");

const STORY_LINES = [
  ".ensure(switchActor)",
  ".send(switchActor, Switch.E.Flip())",
  '.checkpoint("on")',
  ".send(switchActor, Switch.E.Reset())",
  '.checkpoint("reset")',
] as const;

type Scene = {
  readonly at: "start" | "on" | "reset";
  readonly storyLine: number;
  readonly expectedState: "OFF" | "ON";
  readonly spotlight: "button" | "badge";
  readonly caption: string;
};

const SCENES: ReadonlyArray<Scene> = [
  {
    at: "start",
    storyLine: 0,
    expectedState: "OFF",
    spotlight: "button",
    caption: "Initial boot: .ensure(switchActor) mounts OFF; handle spotlights Flip trigger.",
  },
  {
    at: "on",
    storyLine: 2,
    expectedState: "ON",
    spotlight: "button",
    caption: 'Checkpoint "on": Story sends Switch.E.Flip(); UI and actor both show ON.',
  },
  {
    at: "reset",
    storyLine: 4,
    expectedState: "OFF",
    spotlight: "badge",
    caption:
      'Checkpoint "reset": Switch.E.Reset() returns to OFF; handle.declare spotlights badge.',
  },
];

const CODE_LINES: ReadonlyArray<CodeLine> = [
  { id: "hook", code: "const state = useView(actor, (snapshot) => snapshot.state);" },
  {
    id: "flip",
    code: "const flipProps = handle(actor, { onClick: Switch.E.Flip() });",
    tone: "mark",
    note: "spotlight on Flip control",
  },
  {
    id: "declare",
    code: "const badgeProps = handle.declare(actor, Switch.E.Reset());",
    tone: "ok",
    note: "spotlight on Reset badge",
  },
  {
    id: "pres",
    code: 'export const switchTour = definePresentation(flipsOn, { scenes: [{ at: "on" }, { at: "reset" }] });',
    tone: "warn",
    note: "Story checkpoints drive real UI",
  },
];

const cardStatusOf = (playing: boolean, state: string, index: number) => {
  if (playing || state === "ON") return "running" as const;

  if (index === SCENES.length - 1) return "done" as const;

  return "idle" as const;
};

const activeCodeOf = (spotlight: "button" | "badge", index: number) => {
  if (spotlight === "badge") return ["declare", "pres"];

  return index > 0 ? ["flip", "pres"] : ["flip"];
};

function StoryPane({ activeLine }: { readonly activeLine: number }) {
  return (
    <div
      style={{
        minWidth: 0,
        border: "1px solid var(--fs-rule)",
        background: "var(--fs-paper)",
        padding: "0.85rem",
      }}
    >
      <div className="fs-demo-title" style={{ marginBottom: "0.55rem" }}>
        1. Inert Story
      </div>
      <div
        style={{
          fontFamily: "var(--fs-mono)",
          fontSize: "0.73rem",
          lineHeight: 1.6,
          overflowWrap: "anywhere",
          whiteSpace: "pre-wrap",
        }}
      >
        {STORY_LINES.map((line, i) => (
          <div
            key={line}
            style={{
              padding: "0.14rem 0.45rem",
              borderLeft: i === activeLine ? "2px solid var(--fs-mark)" : "2px solid transparent",
              background: i === activeLine ? "var(--fs-mark-wash)" : "transparent",
              color: i === activeLine ? "var(--fs-ink)" : "var(--fs-ink-muted)",
            }}
          >
            {line}
          </div>
        ))}
      </div>
    </div>
  );
}

type HandleSpread = ReturnType<typeof handle>;

function UiBridgePane({
  state,
  spotlight,
  flipProps,
  badgeProps,
}: {
  readonly state: string;
  readonly spotlight: "button" | "badge";
  readonly flipProps: Partial<ComponentProps<"button">>;
  readonly badgeProps: Partial<ComponentProps<"span">>;
}) {
  return (
    <div
      style={{
        minWidth: 0,
        border: "1px solid var(--fs-rule)",
        background: "var(--fs-paper)",
        padding: "0.85rem",
      }}
    >
      <div className="fs-demo-title" style={{ marginBottom: "0.65rem" }}>
        2. React UI + handle
      </div>
      <div style={{ display: "grid", gap: "0.85rem", justifyItems: "start", padding: "0.35rem" }}>
        <button
          type="button"
          {...flipProps}
          className={`fs-btn${spotlight === "button" ? " fs-spotlight" : ""}`}
          data-variant="primary"
        >
          Flip switch ({state})
        </button>
        <span
          {...badgeProps}
          className={`fs-badge${spotlight === "badge" ? " fs-spotlight" : ""}`}
          data-tone={state === "ON" ? "ok" : "neutral"}
        >
          Status: {state}
        </span>
      </div>
    </div>
  );
}

function TruthPane({
  state,
  lifecycle,
  checkpoint,
}: {
  readonly state: string;
  readonly lifecycle: string;
  readonly checkpoint: string;
}) {
  return (
    <div
      style={{
        minWidth: 0,
        border: "1px solid var(--fs-rule)",
        background: "var(--fs-paper)",
        padding: "0.85rem",
      }}
    >
      <div className="fs-demo-title" style={{ marginBottom: "0.65rem" }}>
        3. Synced Truth
      </div>
      <div
        style={{
          display: "grid",
          gap: "0.45rem",
          fontFamily: "var(--fs-mono)",
          fontSize: "0.75rem",
          overflowWrap: "anywhere",
        }}
      >
        <div>
          actor.state:{" "}
          <span className="fs-badge" data-tone={state === "ON" ? "ok" : "mark"}>
            {state}
          </span>
        </div>
        <div>
          lifecycle: <span className="fs-badge">{lifecycle}</span>
        </div>
        <div style={{ color: "var(--fs-ink-muted)" }}>checkpoint: {checkpoint}</div>
      </div>
    </div>
  );
}

type ShellProps = {
  readonly index: number;
  readonly playing: boolean;
  readonly state: string;
  readonly lifecycle: string;
  readonly flipProps: Partial<HandleSpread>;
  readonly badgeProps: Partial<HandleSpread>;
  readonly onTogglePlay: () => void;
  readonly onPrev: () => void;
  readonly onNext: () => void;
  readonly onManualReset: () => void;
};

function PresentationShell({
  index,
  playing,
  state,
  lifecycle,
  flipProps,
  badgeProps,
  onTogglePlay,
  onPrev,
  onNext,
  onManualReset,
}: ShellProps) {
  const scene = SCENES[index] ?? SCENES[0];
  const spotlight = scene?.spotlight ?? "button";

  return (
    <DiagramCard
      status={cardStatusOf(playing, state, index)}
      title="Presentations & handle · SwitchMachine"
      summary={scene?.caption ?? ""}
      headerRight={
        <>
          <button type="button" className="fs-btn" data-variant="primary" onClick={onTogglePlay}>
            {playing ? "❚❚ Pause" : "▶ Play scenes"}
          </button>
          <button type="button" className="fs-btn" disabled={index === 0} onClick={onPrev}>
            ← Prev
          </button>
          <button
            type="button"
            className="fs-btn"
            disabled={index === SCENES.length - 1}
            onClick={onNext}
          >
            Next →
          </button>
        </>
      }
      controls={
        <div className="fs-kcard-row">
          <span className="fs-control-label">Checkpoint:</span>
          <span className="fs-badge" data-tone="mark">
            {scene?.at ?? "start"}
          </span>
          <EventButton label="Reset()" disabled={state === "OFF"} onClick={onManualReset} />
        </div>
      }
      code={
        <CodeStrip
          title="SwitchPanel + handle"
          lines={CODE_LINES}
          activeIds={activeCodeOf(spotlight, index)}
        />
      }
      caption={
        <>
          <b>Interactive preview:</b> click <code>▶ Play scenes</code> (or click the live{" "}
          <code>Switch</code> button in Pane 2 directly) to see real <code>handle</code> +{" "}
          <code>handle.declare</code> keep UI controls, spotlight, and <code>SwitchMachine</code>{" "}
          truth synchronized.
        </>
      }
    >
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
          gap: "0.85rem",
        }}
      >
        <StoryPane activeLine={scene?.storyLine ?? 0} />
        <UiBridgePane
          state={state}
          spotlight={spotlight}
          flipProps={flipProps}
          badgeProps={badgeProps}
        />
        <TruthPane state={state} lifecycle={lifecycle} checkpoint={scene?.at ?? "start"} />
      </div>
    </DiagramCard>
  );
}

function LivePresentationDemo() {
  const actor = useActorByRef(switchRef, {});
  const snap = useView(actor, (s) => ({ state: s.state, lifecycle: s.lifecycle }));
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);

  const baseFlipProps = handle(actor, { onClick: Switch.E.Flip() });
  const badgeProps = handle.declare(actor, Switch.E.Reset());

  const flipProps: Partial<HandleSpread> = {
    ...baseFlipProps,
    onClick: (event) => {
      baseFlipProps.onClick?.(event);
      setPlaying(false);
      setIndex(snap.state === "OFF" ? 1 : 2);
    },
  };

  const applySceneIndex = (nextIndex: number) => {
    const target = SCENES[nextIndex];

    if (target === undefined) return;

    setIndex(nextIndex);

    if (target.expectedState === "ON" && snap.state === "OFF") {
      actor.send(Switch.E.Flip());
    } else if (target.expectedState === "OFF" && snap.state === "ON") {
      actor.send(Switch.E.Reset());
    }
  };

  const applyRef = useRef(applySceneIndex);
  applyRef.current = applySceneIndex;

  useEffect(() => {
    if (!playing) return;

    const timer = window.setTimeout(() => {
      if (index + 1 >= SCENES.length) {
        setPlaying(false);

        return;
      }

      applyRef.current(index + 1);
    }, 1500);

    return () => window.clearTimeout(timer);
  }, [playing, index]);

  const togglePlay = () => {
    if (!playing && index >= SCENES.length - 1) {
      applySceneIndex(0);
      setPlaying(true);

      return;
    }

    setPlaying((current) => !current);
  };

  return (
    <PresentationShell
      index={index}
      playing={playing}
      state={snap.state}
      lifecycle={snap.lifecycle}
      flipProps={flipProps}
      badgeProps={badgeProps}
      onTogglePlay={togglePlay}
      onPrev={() => {
        setPlaying(false);
        applySceneIndex(Math.max(0, index - 1));
      }}
      onNext={() => {
        setPlaying(false);
        applySceneIndex(Math.min(SCENES.length - 1, index + 1));
      }}
      onManualReset={() => {
        setPlaying(false);
        actor.send(Switch.E.Reset());
        setIndex(2);
      }}
    />
  );
}

function LivePresentationHost() {
  const setup = useMemo(
    () =>
      runtimeSetup({
        app: app({ id: "docs-presentation", machines: { switch: SwitchMachine } }),
      }),
    [],
  );

  return (
    <FlowProvider setup={setup}>
      <LivePresentationDemo />
    </FlowProvider>
  );
}

export function PresentationDemo() {
  const hydrated = useHydrated();

  if (!hydrated) {
    return (
      <PresentationShell
        index={0}
        playing={false}
        state="OFF"
        lifecycle="active"
        flipProps={{}}
        badgeProps={{}}
        onTogglePlay={() => undefined}
        onPrev={() => undefined}
        onNext={() => undefined}
        onManualReset={() => undefined}
      />
    );
  }

  return <LivePresentationHost />;
}
