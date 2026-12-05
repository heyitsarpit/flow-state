import { Menu as BaseMenu, type MenuRootChangeEventDetails } from "@base-ui/react/menu";
import { memo } from "react";
import type { Actor } from "flow-state";
import { handle, useActorByRef, useView } from "flow-state/react";
import { composerOf, Inbox, Menu, type ThreadView } from "../machines.ts";
import { formatThreadTime, Thread } from "../services.ts";

type ThreadRowProps = {
  readonly inbox: Actor<typeof Inbox>;
  readonly menu: Actor<typeof Menu>;
  readonly thread: ThreadView;
  readonly selected: boolean;
  readonly menuOpen: boolean;
};

const isProtectedOverlayClick = (event: Event) =>
  event.target instanceof Element &&
  event.target.closest("[data-flow-player], .inspector-sidebar") !== null;

export const ThreadRow = memo(function ThreadRow({
  inbox,
  menu,
  thread,
  selected,
  menuOpen,
}: ThreadRowProps) {
  const composer = useActorByRef(composerOf(thread.id), {});
  const composerState = useView(composer, (s) => s.state);
  const threadMeta = useView(inbox, (s) => Thread.get(s, { id: thread.id }, ["id"]));

  const onOpenChange = handle.useCallback(
    menu,
    (open: boolean, details: MenuRootChangeEventDetails) => {
      if (open) return Menu.E.Open({ threadId: thread.id });

      if (details.reason === "item-press") return null;

      if (details.reason === "outside-press" && isProtectedOverlayClick(details.event)) {
        details.cancel();

        return null;
      }

      return Menu.E.Close({ threadId: thread.id, reason: details.reason });
    },
    { sends: [Menu.E.Open, Menu.E.Close], name: "onOpenChange" },
  );

  const lastMessage = thread.messages.at(-1);
  const deliverySending = composerState === "OPEN.SENDING";
  const deliveryUncertain = composerState === "OPEN.UNCERTAIN";

  return (
    <li
      className={`thread-row${selected ? " is-selected" : ""}${thread.unread ? " is-unread" : ""}${menuOpen ? " is-menu-open" : ""}`}
      data-thread-id={thread.id}
    >
      <button
        type="button"
        className="thread-select-btn"
        aria-label={`Select thread from ${thread.customer}`}
        aria-current={selected ? "true" : undefined}
        {...handle(inbox, { onClick: Inbox.E.SelectThread({ threadId: thread.id }) })}
      >
        <div className="thread-row-top">
          <div className="thread-sender-wrap">
            {thread.unread && <span className="unread-dot" aria-label="Unread" />}
            <span className="thread-sender">{thread.customer}</span>
            <span className="thread-company">{thread.company}</span>
          </div>
          <span className="thread-time">{formatThreadTime(thread.updatedAt)}</span>
        </div>

        <div className="thread-subject">{thread.subject}</div>
        <div className="thread-snippet">{lastMessage?.body ?? ""}</div>

        <div className="thread-meta-tags">
          <span className={`priority-tag priority-${thread.priority}`}>{thread.priority}</span>
          {thread.snoozedUntil !== null && (
            <span className="meta-tag meta-snoozed">Snoozed · {thread.snoozedUntil}</span>
          )}
          {thread.escalated && <span className="meta-tag meta-escalated">Tier 2</span>}
          {thread.archived && <span className="meta-tag meta-archived">Archived</span>}
          {deliverySending && <span className="meta-tag meta-sending">Sending…</span>}
          {deliveryUncertain && <span className="meta-tag meta-failed">Reply uncertain</span>}
          {threadMeta?.uncertain === true && (
            <span className="meta-tag meta-failed">Sync uncertain</span>
          )}
        </div>
      </button>

      <div className="thread-actions">
        <button
          type="button"
          className={`icon-btn${thread.starred ? " is-starred" : ""}`}
          aria-label={thread.starred ? `Unstar ${thread.customer}` : `Star ${thread.customer}`}
          title={thread.starred ? "Unstar" : "Star"}
          {...handle(inbox, { onClick: Inbox.E.ToggleStar({ threadId: thread.id }) })}
        >
          {thread.starred ? "★" : "☆"}
        </button>

        <button
          type="button"
          className="icon-btn"
          aria-label={
            thread.archived ? `Restore ${thread.customer}` : `Archive ${thread.customer}`
          }
          title={thread.archived ? "Restore to Open" : "Archive"}
          {...handle(inbox, {
            onClick: thread.archived
              ? Inbox.E.Restore({ threadId: thread.id })
              : Inbox.E.Archive({ threadId: thread.id }),
          })}
        >
          {thread.archived ? "↩" : "⌧"}
        </button>

        <BaseMenu.Root modal={false} open={menuOpen} onOpenChange={onOpenChange}>
          <BaseMenu.Trigger
            className={`icon-btn menu-trigger${menuOpen ? " is-active" : ""}`}
            aria-label={`Actions for ${thread.customer}`}
            title="More actions"
            {...handle.declare(menu, Menu.E.Open({ threadId: thread.id }))}
          >
            ⋯
          </BaseMenu.Trigger>
          <BaseMenu.Portal>
            <BaseMenu.Positioner align="end" sideOffset={6} className="menu-positioner">
              <BaseMenu.Popup className="menu-popup">
                <div className="menu-header">Triage · {thread.customer}</div>
                <BaseMenu.Item
                  className="menu-item"
                  aria-label="Snooze until tomorrow"
                  {...handle(menu, {
                    onClick: Menu.E.Snooze({ threadId: thread.id, until: "Tomorrow 09:00" }),
                  })}
                >
                  <span className="menu-item-icon" aria-hidden="true">
                    ⏰
                  </span>
                  <span>Snooze until tomorrow</span>
                </BaseMenu.Item>
                <BaseMenu.Item
                  className="menu-item"
                  aria-label="Escalate to Tier 2"
                  {...handle(menu, {
                    onClick: Menu.E.Escalate({ threadId: thread.id }),
                  })}
                >
                  <span className="menu-item-icon" aria-hidden="true">
                    ⚡
                  </span>
                  <span>Escalate to Tier 2</span>
                </BaseMenu.Item>
              </BaseMenu.Popup>
            </BaseMenu.Positioner>
          </BaseMenu.Portal>
        </BaseMenu.Root>
      </div>
    </li>
  );
});
