import { Option } from "effect";
import { useState } from "react";
import { handle, useActorByRef, useOnEmit, useView } from "flow-state/react";
import { composerOf, ReplyComposer, type ThreadView } from "../machines.ts";

type ThreadDetailProps = {
  readonly thread: ThreadView | undefined;
};

const statusLabel = (thread: ThreadView, composerState: string) => {
  if (composerState === "OPEN.SENDING") return { tone: "sending", text: "Sending reply…" };
  if (composerState === "OPEN.UNCERTAIN") return { tone: "failed", text: "Delivery uncertain · Retry ready" };
  if (composerState === "GONE") return { tone: "failed", text: "Thread removed" };
  if (thread.archived) return { tone: "archived", text: "Archived" };
  if (thread.snoozedUntil !== null) return { tone: "snoozed", text: `Snoozed · ${thread.snoozedUntil}` };
  if (thread.escalated) return { tone: "escalated", text: "Escalated · Tier 2" };

  return { tone: "open", text: "Open" };
};

export function ThreadDetail({ thread }: ThreadDetailProps) {
  if (thread === undefined) {
    return (
      <section className="detail-pane detail-empty">
        <div className="empty-card">
          <h3>No thread selected</h3>
          <p>Choose a thread from the queue or adjust your search filter.</p>
        </div>
      </section>
    );
  }

  return <ThreadDetailContent key={thread.id} thread={thread} />;
}

function ThreadDetailContent({ thread }: { readonly thread: ThreadView }) {
  const composer = useActorByRef(composerOf(thread.id), {});
  const [notice, setNotice] = useState<string | null>(null);

  useOnEmit(composer, {
    Notice: ({ kind, text }) => {
      if (kind === "sent") setNotice(text);
      else setNotice(null);
    },
  });

  const composerState = useView(composer, (s) => s.state);
  const draft = useView(composer, (s) => s.memory.draft);
  const pendingBody = useView(composer, (s) => s.memory.pendingBody);
  const failureReason = useView(composer, (s) => s.memory.failureReason);
  const replyRow = useView(composer, (s) =>
    ReplyComposer.O.sendReply.get(s.operations, { threadId: thread.id }),
  );

  const isIdle = composerState === "OPEN.IDLE";
  const isSending = composerState === "OPEN.SENDING";
  const isUncertain = composerState === "OPEN.UNCERTAIN";
  const isGone = composerState === "GONE";

  const sendingBody = Option.getOrElse(pendingBody, () => "");
  const attemptId = Option.flatMap(replyRow, (row) => Option.fromUndefinedOr(row.attempt?.id));
  const retryCount = Option.match(replyRow, { onNone: () => 0, onSome: (row) => row.retryCount });
  const reasonText = Option.getOrElse(failureReason, () => "Connection dropped before response");

  const canSend = !thread.archived && isIdle && draft.trim().length > 0;
  const canRetry = !thread.archived && isUncertain;
  const badge = statusLabel(thread, composerState);

  return (
    <section className="detail-pane" aria-label="Thread detail">
      <header className="detail-header">
        <div>
          <div className="detail-eyebrow">
            <span className="thread-id">{thread.id}</span>
            <span className={`priority-tag priority-${thread.priority}`}>{thread.priority}</span>
            {thread.starred && <span className="meta-tag meta-starred">★ Starred</span>}
          </div>
          <h2 className="detail-subject">{thread.subject}</h2>
          <div className="detail-customer">
            <strong>{thread.customer}</strong> · {thread.company} ·{" "}
            <span className="detail-email">{thread.email}</span>
          </div>
        </div>
        <div className={`status-badge status-${badge.tone}`} data-testid="thread-status-badge">
          <span className="status-dot" />
          <span>{badge.text}</span>
        </div>
      </header>

      <div className="messages-list">
        {thread.messages.map((msg) => (
          <article
            key={msg.id}
            className={`message-card ${msg.role === "agent" ? "is-agent" : "is-customer"}`}
          >
            <div className="message-meta">
              <strong>{msg.author}</strong>
              <span>{msg.at}</span>
            </div>
            <p className="message-body">{msg.body}</p>
          </article>
        ))}

        {isSending && (
          <article className="message-card is-agent is-optimistic">
            <div className="message-meta">
              <strong>You (Support)</strong>
              <span>Sending…</span>
            </div>
            <p className="message-body">{sendingBody}</p>
          </article>
        )}

        {isUncertain && (
          <article className="message-card is-agent is-failed">
            <div className="message-meta">
              <strong>You (Support) · Unconfirmed</strong>
              {Option.isSome(attemptId) && (
                <span className="attempt-pill">Attempt {attemptId.value}</span>
              )}
            </div>
            <p className="message-body">{sendingBody}</p>
            <div className="failure-banner" role="status">
              <div>
                <strong>Delivery uncertain:</strong> {reasonText}
                <div className="failure-sub">
                  Lane holds idempotency key{" "}
                  <code>{Option.getOrElse(attemptId, () => "pending")}</code> (retries:{" "}
                  {retryCount}/3). Retrying re-uses this exact Attempt ID so the server never creates
                  duplicate replies.
                </div>
              </div>
              <button
                type="button"
                className="btn-ghost-sm"
                aria-label="Discard uncertain reply"
                {...handle(composer, { onClick: ReplyComposer.E.DiscardReply({}) })}
              >
                Discard
              </button>
            </div>
          </article>
        )}

        {isIdle && Option.isSome(failureReason) && (
          <div className="failure-banner" role="status">
            <div>
              <strong>Reply not delivered:</strong> {failureReason.value}
            </div>
          </div>
        )}
      </div>

      <div className="composer-panel">
        <label className="composer-label" htmlFor={`reply-${thread.id}`}>
          Reply to {thread.customer}
        </label>
        <textarea
          id={`reply-${thread.id}`}
          className="composer-textarea"
          aria-label="Reply message"
          rows={3}
          placeholder={
            isGone
              ? "This thread was removed from the server."
              : thread.archived
                ? "Restore thread from archive before replying…"
                : isUncertain
                  ? "Retry or discard the held reply above before composing a new one…"
                  : "Write a clear, helpful reply…"
          }
          value={draft}
          disabled={!isIdle || thread.archived}
          {...handle(composer, {
            onChange: ReplyComposer.E.DraftChanged.from((e) => ({
              body: e.currentTarget.value,
            })),
          })}
        />
        <div className="composer-footer">
          <span className="composer-hint">
            {isSending
              ? "Waiting on SupportApi transaction…"
              : isUncertain
                ? "Send locked while Attempt is held — use Retry Safely."
                : thread.archived
                  ? "Thread is archived."
                  : notice !== null
                    ? notice
                    : "Synced with ReplyComposer + sendReply lane"}
          </span>
          <div className="composer-buttons">
            <button
              type="button"
              className={`btn-retry${canRetry ? " is-ready" : ""}`}
              aria-label="Retry reply safely"
              disabled={!canRetry}
              {...handle(composer, { onClick: ReplyComposer.E.RetryReply({}) })}
            >
              Retry Safely
            </button>
            <button
              type="button"
              className="btn-primary"
              aria-label="Send reply"
              disabled={!canSend}
              {...handle(composer, {
                onClick: ReplyComposer.E.SendReply({}),
              })}
            >
              {isSending ? "Sending…" : "Send Reply"}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
