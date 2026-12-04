import { Effect } from "effect";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Runtime } from "flow-state";
import { FlowProvider } from "flow-state/react";
import { type Fired, observe, type PlaybackReport, StoryPlayer } from "flow-state/testing";
import { surfaceOf } from "flow-state";
import { InboxWorkspace } from "./components/InboxWorkspace.tsx";
import { PlaybackInspector, type PlayerStatus } from "./components/PlaybackInspector.tsx";
import { liveSetup, type supportApp } from "./machines.ts";
import {
  failedReplyRetryTour,
  menuCallbackTour,
  TOURS,
  triageArchiveTour,
} from "./presentations.ts";
import { liveNetworkSimulator, type SupportApi } from "./services.ts";

type AppMode = "presentation" | "live";
type ThemeMode = "light" | "dark";

const INITIAL_STATUS: PlayerStatus = {
  frame: 0,
  step: -1,
  scene: null,
  mode: "paused",
  busy: false,
};

const readOverlayStatus = (overlay: HTMLElement | null): PlayerStatus => {
  if (overlay === null) return INITIAL_STATUS;

  const { frame, step, scene, mode } = overlay.dataset;

  return {
    frame: Number(frame ?? 0),
    step: Number(step ?? -1),
    scene: scene ?? null,
    mode: mode ?? "paused",
    busy: overlay.getAttribute("aria-busy") === "true",
  };
};

export function App() {
  const [appMode, setAppMode] = useState<AppMode>("presentation");
  const [theme, setTheme] = useState<ThemeMode>("light");
  const [activeTourId, setActiveTourId] = useState<string>(TOURS[0]!.id);
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);

  const [reports, setReports] = useState<ReadonlyArray<PlaybackReport>>([]);
  const [playerStatus, setPlayerStatus] = useState<PlayerStatus>(INITIAL_STATUS);
  const [restartEpoch, setRestartEpoch] = useState(0);

  const [liveRuntime, setLiveRuntime] = useState<Runtime<SupportApi, typeof supportApp> | null>(
    null,
  );
  const [liveEpoch, setLiveEpoch] = useState(0);
  const [liveFired, setLiveFired] = useState<ReadonlyArray<Fired>>([]);

  const disposeQueueRef = useRef<Promise<void>>(Promise.resolve());
  const playerHostRef = useRef<HTMLDivElement>(null);

  const liveNetwork = useSyncExternalStore(
    liveNetworkSimulator.subscribe,
    liveNetworkSimulator.getSnapshot,
    liveNetworkSimulator.getSnapshot,
  );

  const activeTour = TOURS.find((t) => t.id === activeTourId) ?? TOURS[0]!;

  useEffect(() => {
    document.documentElement.dataset["theme"] = theme;
  }, [theme]);

  useEffect(() => {
    if (appMode !== "live") return undefined;

    let cancelled = false;
    let active: Runtime<SupportApi, typeof supportApp> | null = null;
    let stopObserve: () => void = () => undefined;

    const boot = async () => {
      await disposeQueueRef.current;

      if (cancelled) return;

      const runtime = liveSetup.construct();
      active = runtime;
      stopObserve = observe(surfaceOf(runtime)).subscribe((record) => {
        if ("origin" in record) {
          setLiveFired((prev) => [...prev.slice(-49), record]);
        }
      });
      setLiveRuntime(runtime);
      await Effect.runPromiseExit(runtime.ready());
    };

    void boot();

    return () => {
      cancelled = true;
      stopObserve();
      const rt = active;

      if (rt !== null) {
        setLiveRuntime(null);
        disposeQueueRef.current = disposeQueueRef.current
          .then(() => Effect.runPromiseExit(rt.dispose()))
          .then(() => undefined);
      }
    };
  }, [appMode, liveEpoch]);

  useEffect(() => {
    if (appMode !== "presentation") return undefined;

    const host = playerHostRef.current;

    if (host === null) return undefined;

    const syncStatus = () => {
      setPlayerStatus(readOverlayStatus(host.querySelector<HTMLElement>("[data-flow-player]")));
    };

    const observer = new MutationObserver(syncStatus);
    observer.observe(host, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-frame", "data-step", "data-scene", "data-mode", "aria-busy"],
    });

    const onRestartClick = (event: MouseEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest('button[aria-label="Restart"]') !== null
      ) {
        setReports([]);
      }
    };

    host.addEventListener("click", onRestartClick, true);
    syncStatus();

    return () => {
      observer.disconnect();
      host.removeEventListener("click", onRestartClick, true);
    };
  }, [appMode, activeTourId, restartEpoch]);

  const handleReport = useCallback((report: PlaybackReport) => {
    setReports((prev) => [...prev, report]);
  }, []);

  const selectTour = (tourId: string) => {
    setActiveTourId(tourId);
    setReports([]);
    setPlayerStatus(INITIAL_STATUS);
  };

  const switchMode = (next: AppMode) => {
    setAppMode(next);

    if (next === "presentation") {
      setReports([]);
      setPlayerStatus(INITIAL_STATUS);
    }
  };

  const resetLiveDemo = () => {
    const current = liveRuntime;
    setLiveRuntime(null);
    setLiveFired([]);
    liveNetworkSimulator.reset();

    if (current !== null) {
      disposeQueueRef.current = disposeQueueRef.current
        .then(() => Effect.runPromiseExit(current.dispose({ forget: true })))
        .then(() => undefined);
    }

    setLiveEpoch((n) => n + 1);
  };

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            FS
          </div>
          <div>
            <div className="brand-title">Support Inbox & Triage Desk</div>
            <div className="brand-sub">
              Flow State v3 · UI Bridge (<code>handle</code>, <code>handle.declare</code>,{" "}
              <code>handle.useCallback</code>, <code>.from</code>) &amp;{" "}
              <code>&lt;StoryPlayer&gt;</code>
            </div>
          </div>
        </div>

        <div className="header-controls">
          <div className="mode-switch" role="group" aria-label="Workspace mode">
            <button
              type="button"
              className={`mode-btn${appMode === "presentation" ? " is-active" : ""}`}
              onClick={() => switchMode("presentation")}
            >
              Story Presentation
            </button>
            <button
              type="button"
              className={`mode-btn${appMode === "live" ? " is-active" : ""}`}
              onClick={() => switchMode("live")}
            >
              Live App
            </button>
          </div>

          {appMode === "live" && (
            <div className="live-toolbar">
              <button
                type="button"
                className={`fault-toggle${liveNetwork.simulateFailure ? " is-faulty" : ""}`}
                onClick={() =>
                  liveNetworkSimulator.setSimulateFailure(!liveNetwork.simulateFailure)
                }
                aria-pressed={liveNetwork.simulateFailure}
              >
                <span className="fault-dot" />
                {liveNetwork.simulateFailure ? "Server: Failing (503)" : "Server: Healthy"}
              </button>
              <button type="button" className="btn-secondary-sm" onClick={resetLiveDemo}>
                Reset Inbox
              </button>
            </div>
          )}

          <button
            type="button"
            className="theme-toggle"
            aria-label={`Switch to ${theme === "light" ? "dark" : "light"} theme`}
            onClick={() => setTheme((prev) => (prev === "light" ? "dark" : "light"))}
          >
            {theme === "light" ? "Dark" : "Light"}
          </button>
        </div>
      </header>

      {appMode === "presentation" && (
        <div className="tour-strip" role="region" aria-label="Recorded presentations">
          <div className="tour-tabs" role="tablist" aria-label="Select presentation tour">
            {TOURS.map((tour, index) => (
              <button
                key={tour.id}
                type="button"
                role="tab"
                aria-selected={tour.id === activeTour.id}
                className={`tour-tab${tour.id === activeTour.id ? " is-active" : ""}`}
                onClick={() => selectTour(tour.id)}
              >
                <span className="tour-num">0{index + 1}</span>
                <span className="tour-tab-text">
                  <strong>{tour.title}</strong>
                  <small>{tour.summary}</small>
                </span>
                <span className="tour-badge">{tour.badge}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            className="btn-secondary-sm"
            onClick={() => {
              setReports([]);
              setRestartEpoch((n) => n + 1);
            }}
            title="Re-record the active Story and reset playback"
          >
            Re-run Story
          </button>
        </div>
      )}

      <div className="app-layout">
        <main className="main-stage">
          {appMode === "presentation" ? (
            <div className="player-stage-host" ref={playerHostRef}>
              {activeTour.id === "triage-archive" ? (
                <StoryPlayer
                  key={`triage-archive-${restartEpoch}`}
                  presentation={triageArchiveTour}
                  onReport={handleReport}
                >
                  <InboxWorkspace />
                </StoryPlayer>
              ) : activeTour.id === "failed-retry" ? (
                <StoryPlayer
                  key={`failed-retry-${restartEpoch}`}
                  presentation={failedReplyRetryTour}
                  onReport={handleReport}
                >
                  <InboxWorkspace />
                </StoryPlayer>
              ) : (
                <StoryPlayer
                  key={`menu-callback-${restartEpoch}`}
                  presentation={menuCallbackTour}
                  onReport={handleReport}
                >
                  <InboxWorkspace />
                </StoryPlayer>
              )}
            </div>
          ) : liveRuntime !== null ? (
            <div className="live-stage-host">
              <div className="live-banner">
                <span>
                  <strong>Live Flow Runtime</strong> · IndexedDB persisted · Click rows, open
                  menus (<code>Esc</code> to dismiss), or toggle <strong>Server: Failing</strong>{" "}
                  and send a reply to test idempotent retry.
                </span>
              </div>
              <FlowProvider runtime={liveRuntime}>
                <InboxWorkspace />
              </FlowProvider>
            </div>
          ) : (
            <div className="boot-placeholder">Starting live Flow Runtime…</div>
          )}
        </main>

        <PlaybackInspector
          appMode={appMode}
          collapsed={inspectorCollapsed}
          onToggleCollapse={() => setInspectorCollapsed((c) => !c)}
          status={playerStatus}
          scenes={activeTour.presentation.scenes}
          reports={reports}
          onClearReports={() => setReports([])}
          liveFired={liveFired}
          liveNetwork={liveNetwork}
          onClearLiveLog={() => setLiveFired([])}
        />
      </div>
    </div>
  );
}
