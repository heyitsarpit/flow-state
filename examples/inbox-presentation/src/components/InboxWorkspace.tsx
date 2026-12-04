import { useActorByRef, useView } from "flow-state/react";
import {
  type FilterKind,
  inboxRef,
  matchesThreadFilter,
  menuRef,
  type ThreadItem,
  withMenuTriage,
} from "../machines.ts";
import { SearchBar } from "./SearchBar.tsx";
import { ThreadDetail } from "./ThreadDetail.tsx";
import { ThreadRow } from "./ThreadRow.tsx";

const countsFor = (threads: ReadonlyArray<ThreadItem>): Readonly<Record<FilterKind, number>> => ({
  open: threads.filter((t) => !t.archived).length,
  starred: threads.filter((t) => !t.archived && t.starred).length,
  snoozed: threads.filter((t) => !t.archived && t.snoozedUntil !== "").length,
  archived: threads.filter((t) => t.archived).length,
  all: threads.length,
});

export function InboxWorkspace() {
  const inbox = useActorByRef(inboxRef, {});
  const menu = useActorByRef(menuRef, {});

  const rawThreads = useView(inbox, (s) => s.memory.threads);
  const selectedId = useView(inbox, (s) => s.memory.selectedId);
  const query = useView(inbox, (s) => s.memory.query);
  const filter = useView(inbox, (s) => s.memory.filter);
  const openFor = useView(menu, (s) => (s.state === "OPEN" ? s.memory.openFor : ""));
  const snoozed = useView(menu, (s) => s.memory.snoozed);
  const escalated = useView(menu, (s) => s.memory.escalated);

  const threads = withMenuTriage(rawThreads, snoozed, escalated);

  const visible = threads.filter((t) => matchesThreadFilter(t, filter, query));
  const selectedThread = visible.find((t) => t.id === selectedId) ?? threads.find((t) => t.id === selectedId);
  const counts = countsFor(threads);

  return (
    <div className="workspace-shell">
      <SearchBar inbox={inbox} query={query} filter={filter} counts={counts} />

      <div className="workspace-grid">
        <aside className="thread-list-pane" aria-label="Thread queue">
          <div className="pane-header">
            <span>
              {visible.length} {visible.length === 1 ? "thread" : "threads"}
            </span>
            {openFor !== "" && <span className="menu-open-pill">Menu: {openFor}</span>}
          </div>

          {visible.length === 0 ? (
            <div className="list-empty">
              <p>No threads match "{query || filter}".</p>
            </div>
          ) : (
            <ul className="thread-list">
              {visible.map((thread) => (
                <ThreadRow
                  key={thread.id}
                  inbox={inbox}
                  menu={menu}
                  thread={thread}
                  selected={thread.id === selectedThread?.id}
                  menuOpen={openFor === thread.id}
                />
              ))}
            </ul>
          )}
        </aside>

        <ThreadDetail inbox={inbox} thread={selectedThread} />
      </div>
    </div>
  );
}
