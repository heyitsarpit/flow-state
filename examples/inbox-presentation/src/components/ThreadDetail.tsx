import type { Actor } from "flow-state";
import { handle } from "flow-state/react";
import { Inbox, ReplyDelivery, type ThreadItem } from "../machines.ts";

type ThreadDetailProps = {
  readonly inbox: Actor<typeof Inbox>;
  readonly thread: ThreadItem | undefined;
};

const statusLabel = (thread: ThreadItem) => {
  if (ReplyDelivery.guards.Sending(thread.replyDelivery)) return { tone: "sending", text: "Sending reply…" };
  if (ReplyDelivery.guards.Failed(thread.replyDelivery)) return { tone: "failed", text: "Delivery uncertain · Retry ready" };
  if (thread.archived) return { tone: "archived", text: "Archived" };
  if (thread.snoozedUntil !== "") return { tone: "snoozed", text: `Snoozed · ${thread.snoozedUntil}` };
  if (thread.escalated) return { tone: "escalated", text: "Escalated · Tier 2" };

  return { tone: "open", text: "Open" };
};

export function ThreadDetail({ inbox, thread }: ThreadDetailProps) {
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

  const delivery = thread.replyDelivery;
  const isIdle = ReplyDelivery.guards.Idle(delivery);
  const isSending = ReplyDelivery.guards.Sending(delivery);
  const isFailed = ReplyDelivery.guards.Failed(delivery);
  const sendingBody = ReplyDelivery.guards.Sending(delivery) ? delivery.body : "";
  const failedState = ReplyDelivery.guards.Failed(delivery) ? delivery : null;
  const canSend = !thread.archived && isIdle && thread.draft.trim().length > 0;
  const canRetry = !thread.archived && isFailed;
  const badge = statusLabel(thread);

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

        {failedState !== null && (
          <article className="message-card is-agent is-failed">
            <div className="message-meta">
              <strong>You (Support) · Unconfirmed</strong>
              <span className="attempt-pill">Attempt {failedState.attemptId}</span>
            </div>
            <p className="message-body">{failedState.body}</p>
            <div className="failure-banner" role="status">
              <div>
                <strong>Delivery uncertain:</strong> {failedState.reason}
                <div className="failure-sub">
                  Lane holds idempotency key <code>{failedState.attemptId}</code> (retries:{" "}
                  {failedState.retries}/3). Retrying re-uses this exact Attempt ID so the server never
                  creates duplicate replies.
                </div>
              </div>
              <button
                type="button"
                className="btn-ghost-sm"
                aria-label="Discard failed reply"
                {...handle(inbox, { onClick: Inbox.E.DiscardReply({ threadId: thread.id }) })}
              >
                Discard
              </button>
            </div>
          </article>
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
            thread.archived
              ? "Restore thread from archive before replying…"
              : isFailed
                ? "Retry or discard the held reply above before composing a new one…"
                : "Write a clear, helpful reply…"
          }
          value={thread.draft}
          disabled={!isIdle || thread.archived}
          {...handle(inbox, {
            onChange: Inbox.E.DraftChanged.from((e) => ({
              threadId: thread.id,
              body: e.currentTarget.value,
            })),
          })}
        />
        <div className="composer-footer">
          <span className="composer-hint">
            {isSending
              ? "Waiting on SupportApi transaction…"
              : isFailed
                ? "Send locked while Attempt is held — use Retry Safely."
                : thread.archived
                  ? "Thread is archived."
                  : "Synced with InboxMachine + sendReply lane"}
          </span>
          <div className="composer-buttons">
            <button
              type="button"
              className={`btn-retry${canRetry ? " is-ready" : ""}`}
              aria-label="Retry reply safely"
              disabled={!canRetry}
              {...handle(inbox, { onClick: Inbox.E.RetryReply({ threadId: thread.id }) })}
            >
              Retry Safely
            </button>
            <button
              type="button"
              className="btn-primary"
              aria-label="Send reply"
              disabled={!canSend}
              {...handle(inbox, {
                onClick: Inbox.E.SendReply.from(() =>
                  canSend ? { threadId: thread.id, body: thread.draft } : null,
                ),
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
