import { Option } from "effect";
import { useActorByRef, useView } from "flow-state/react";
import {
  type FilterKind,
  inboxRef,
  matchesThreadFilter,
  menuRef,
  SupportDesk,
  type ThreadView,
} from "../machines.ts";
import { SearchBar } from "./SearchBar.tsx";
import { ThreadDetail } from "./ThreadDetail.tsx";
import { ThreadRow } from "./ThreadRow.tsx";

const countsFor = (threads: ReadonlyArray<ThreadView>): Readonly<Record<FilterKind, number>> => ({
  open: threads.filter((t) => !t.archived).length,
  starred: threads.filter((t) => !t.archived && t.starred).length,
  snoozed: threads.filter((t) => !t.archived && t.snoozedUntil !== null).length,
  archived: threads.filter((t) => t.archived).length,
  all: threads.length,
});

export function InboxWorkspace() {
  const inbox = useActorByRef(inboxRef, {});
  const menu = useActorByRef(menuRef, {});

  const threadsAnswer = useView(inbox, (s) => SupportDesk.threads.get(s, {}));
  const selected = useView(inbox, (s) => s.memory.selected);
  const query = useView(inbox, (s) => s.memory.query);
  const filter = useView(inbox, (s) => s.memory.filter);
  const openFor = useView(menu, (s) => (s.state === "OPEN" ? s.memory.openFor : Option.none()));

  const threads = threadsAnswer?.pages.flat() ?? [];
  const visible = threads.filter((t) => matchesThreadFilter(t, filter, query));
  const selectedThread = Option.match(selected, {
    onNone: () => visible[0],
    onSome: (id) => visible.find((t) => t.id === id) ?? threads.find((t) => t.id === id) ?? visible[0],
  });
  const counts = countsFor(threads);
  const openForId = Option.getOrNull(openFor);

  return (
    <div className="workspace-shell">
      <SearchBar inbox={inbox} query={query} filter={filter} counts={counts} />

      <div className="workspace-grid">
        <aside className="thread-list-pane" aria-label="Thread queue">
          <div className="pane-header">
            <span>
              {visible.length} {visible.length === 1 ? "thread" : "threads"}
            </span>
            {openForId !== null && <span className="menu-open-pill">Menu: {openForId}</span>}
          </div>

          {threadsAnswer === undefined ? (
            <div className="list-empty">
              <p>Loading threads…</p>
            </div>
          ) : visible.length === 0 ? (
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
                  menuOpen={openForId === thread.id}
                />
              ))}
            </ul>
          )}
        </aside>

        <ThreadDetail thread={selectedThread} />
      </div>
    </div>
  );
}
