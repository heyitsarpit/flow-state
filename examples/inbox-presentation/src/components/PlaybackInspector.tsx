import type { Fired, PlaybackCode, PlaybackReport, Scene } from "flow-state/testing";
import type { LiveNetworkState } from "../services.ts";

export type PlayerStatus = {
  readonly frame: number;
  readonly step: number;
  readonly scene: string | null;
  readonly mode: string;
  readonly busy: boolean;
};

type PlaybackInspectorProps = {
  readonly appMode: "live" | "presentation";
  readonly collapsed: boolean;
  readonly onToggleCollapse: () => void;
  readonly status: PlayerStatus;
  readonly scenes: ReadonlyArray<Scene<string>>;
  readonly reports: ReadonlyArray<PlaybackReport>;
  readonly onClearReports: () => void;
  readonly liveFired: ReadonlyArray<Fired>;
  readonly liveNetwork: LiveNetworkState;
  readonly onClearLiveLog: () => void;
};

const CODE_TONE: Record<PlaybackCode, string> = {
  ControlFound: "ok",
  Allowed: "ok",
  SentByCallback: "accent",
  ControlAmbiguous: "warn",
  PayloadDiffers: "warn",
  Denied: "warn",
  Mismatch: "danger",
  Gap: "danger",
  PressedOther: "danger",
  UnlistedCallbackEvent: "danger",
};

const formatEventPayload = (event: { readonly _tag: string } & Record<string, unknown>) => {
  const entries = Object.entries(event).filter(([k]) => k !== "_tag");

  if (entries.length === 0) return `${event._tag}()`;

  const fields = entries.map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(", ");

  return `${event._tag}({ ${fields} })`;
};

export function PlaybackInspector({
  appMode,
  collapsed,
  onToggleCollapse,
  status,
  scenes,
  reports,
  onClearReports,
  liveFired,
  liveNetwork,
  onClearLiveLog,
}: PlaybackInspectorProps) {
  if (collapsed) {
    return (
      <aside className="inspector-sidebar is-collapsed" aria-label="Inspector collapsed">
        <button
          type="button"
          className="inspector-collapse-btn"
          onClick={onToggleCollapse}
          aria-label="Expand inspector"
          title="Expand inspector"
        >
          ◀
        </button>
        <span className="collapsed-label">
          {appMode === "presentation" ? `Reports (${reports.length})` : `Live Log (${liveFired.length})`}
        </span>
      </aside>
    );
  }

  return (
    <aside className="inspector-sidebar" aria-label="Flow State inspector">
      <div className="inspector-header">
        <div>
          <div className="inspector-eyebrow">
            {appMode === "presentation" ? "StoryPlayer Telemetry" : "Live Bridge Telemetry"}
          </div>
          <h3 className="inspector-title">
            {appMode === "presentation" ? "Playback Report & Steps" : "Origin & Network Feed"}
          </h3>
        </div>
        <button
          type="button"
          className="inspector-collapse-btn"
          onClick={onToggleCollapse}
          aria-label="Collapse inspector"
          title="Collapse inspector"
        >
          ▶
        </button>
      </div>

      {appMode === "presentation" ? (
        <div className="inspector-body">
          <div className="inspector-stats-grid">
            <div className="stat-box">
              <span className="stat-label">Mode</span>
              <strong className="stat-value">{status.mode || "paused"}</strong>
            </div>
            <div className="stat-box">
              <span className="stat-label">Frame</span>
              <strong className="stat-value">#{status.frame}</strong>
            </div>
            <div className="stat-box">
              <span className="stat-label">Step</span>
              <strong className="stat-value">{status.step}</strong>
            </div>
            <div className="stat-box">
              <span className="stat-label">Scene</span>
              <strong className="stat-value">{status.scene ?? "—"}</strong>
            </div>
          </div>

          <section className="inspector-section">
            <div className="section-head">
              <span>Checkpoints ({scenes.length})</span>
            </div>
            <ol className="scene-checklist">
              {scenes.map((scene) => (
                <li
                  key={scene.at}
                  className={`scene-item${status.scene === scene.at ? " is-current" : ""}`}
                >
                  <span className="scene-dot" />
                  <div className="scene-text">
                    <code>{scene.at}</code>
                    {scene.caption !== undefined && <p>{scene.caption}</p>}
                  </div>
                </li>
              ))}
            </ol>
          </section>

          <section className="inspector-section">
            <div className="section-head">
              <span>PlaybackReports ({reports.length})</span>
              {reports.length > 0 && (
                <button type="button" className="link-btn" onClick={onClearReports}>
                  Clear
                </button>
              )}
            </div>

            {reports.length === 0 ? (
              <p className="inspector-empty">
                Step, play, or press a control to inspect judged PlaybackReports.
              </p>
            ) : (
              <div className="report-list">
                {[...reports].reverse().map((report, index) => (
                  <div
                    key={`${report.step}-${reports.length - index}`}
                    className={`report-card${index === 0 ? " is-latest" : ""}`}
                  >
                    <div className="report-meta">
                      <span>
                        Step {report.step}
                        {report.checkpoint !== null ? ` · @${report.checkpoint}` : ""}
                      </span>
                    </div>
                    <div className="report-codes">
                      {report.codes.map((code) => (
                        <span key={code} className={`code-pill tone-${CODE_TONE[code]}`}>
                          {code}
                        </span>
                      ))}
                    </div>
                    <div className="report-row">
                      <span className="report-k">Expected</span>
                      <code className="report-v">
                        {formatEventPayload(
                          report.expected as { readonly _tag: string } & Record<string, unknown>,
                        )}
                      </code>
                    </div>
                    {report.actual !== undefined && (
                      <div className="report-row">
                        <span className="report-k">Pressed</span>
                        <code className="report-v">
                          {formatEventPayload(
                            report.actual as { readonly _tag: string } & Record<string, unknown>,
                          )}
                        </code>
                      </div>
                    )}
                    {report.control !== undefined && (
                      <div className="report-row">
                        <span className="report-k">Control</span>
                        <span className="report-v">
                          <code>
                            {report.control.source}:{report.control.name}
                          </code>
                          {report.control.label !== null ? ` (“${report.control.label}”)` : ""}
                        </span>
                      </div>
                    )}
                    {report.cause !== undefined && (
                      <div className="report-row">
                        <span className="report-k">Gap Cause</span>
                        <code className="report-v tone-danger-text">{report.cause}</code>
                      </div>
                    )}
                    {report.reasons !== undefined && report.reasons.length > 0 && (
                      <div className="report-row">
                        <span className="report-k">Denied</span>
                        <code className="report-v">{report.reasons.join(", ")}</code>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : (
        <div className="inspector-body">
          <section className="inspector-section">
            <div className="section-head">
              <span>Simulated SupportApi Server</span>
            </div>
            <div className="network-card">
              <div className="network-stat">
                <span>HTTP Requests</span>
                <strong>{liveNetwork.totalRequests}</strong>
              </div>
              <div className="network-stat">
                <span>Unique Deliveries</span>
                <strong>{liveNetwork.uniqueDeliveries}</strong>
              </div>
              <div className="network-outcome">{liveNetwork.lastOutcome}</div>
              {liveNetwork.lastIdempotencyKey !== null && (
                <div className="network-key">
                  Idempotency-Key: <code>{liveNetwork.lastIdempotencyKey}</code>
                </div>
              )}
            </div>
          </section>

          <section className="inspector-section">
            <div className="section-head">
              <span>Bridge Fired Origins ({liveFired.length})</span>
              {liveFired.length > 0 && (
                <button type="button" className="link-btn" onClick={onClearLiveLog}>
                  Clear
                </button>
              )}
            </div>

            {liveFired.length === 0 ? (
              <p className="inspector-empty">
                Interact with the search box, rows, menus, or reply composer to see live{" "}
                <code>handle</code> origins.
              </p>
            ) : (
              <div className="report-list">
                {[...liveFired].reverse().map((entry, index) => (
                  <div key={liveFired.length - index} className="report-card">
                    <div className="report-codes">
                      <span className="code-pill tone-accent">{entry.origin.via}</span>
                      <span className="code-pill tone-ok">{entry.origin.name}</span>
                      <span className="code-pill">{entry.origin.input}</span>
                      {entry.origin.reason !== undefined && (
                        <span className="code-pill tone-warn">{entry.origin.reason}</span>
                      )}
                    </div>
                    <div className="report-row">
                      <span className="report-k">Actor</span>
                      <code className="report-v">{entry.actor.join("/")}</code>
                    </div>
                    <div className="report-row">
                      <span className="report-k">Event</span>
                      <code className="report-v">
                        {entry.event !== null
                          ? formatEventPayload(
                              entry.event as { readonly _tag: string } & Record<string, unknown>,
                            )
                          : "null (ignored)"}
                      </code>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </aside>
  );
}
