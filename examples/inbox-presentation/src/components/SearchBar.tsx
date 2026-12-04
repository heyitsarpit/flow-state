import { handle } from "flow-state/react";
import type { Actor } from "flow-state";
import { type FilterKind, Inbox } from "../machines.ts";

type SearchBarProps = {
  readonly inbox: Actor<typeof Inbox>;
  readonly query: string;
  readonly filter: FilterKind;
  readonly counts: Readonly<Record<FilterKind, number>>;
};

const FILTERS: ReadonlyArray<{ readonly id: FilterKind; readonly label: string }> = [
  { id: "open", label: "Open" },
  { id: "starred", label: "Starred" },
  { id: "snoozed", label: "Snoozed" },
  { id: "archived", label: "Archived" },
  { id: "all", label: "All" },
];

export function SearchBar({ inbox, query, filter, counts }: SearchBarProps) {
  return (
    <div className="search-bar">
      <div className="search-input-wrap">
        <svg
          className="search-icon"
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
          width="16"
          height="16"
        >
          <path
            d="M14.5 14.5L18 18M9 16a7 7 0 100-14 7 7 0 000 14z"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
        </svg>
        <input
          type="search"
          className="search-input"
          aria-label="Search inbox"
          placeholder="Search customer, subject, or message…"
          value={query}
          {...handle(inbox, {
            onChange: Inbox.E.QueryChanged.from((e) => ({ query: e.currentTarget.value })),
          })}
        />
        {query !== "" && (
          <button
            type="button"
            className="search-clear"
            aria-label="Clear search"
            {...handle(inbox, { onClick: Inbox.E.QueryChanged({ query: "" }) })}
          >
            Clear
          </button>
        )}
      </div>

      <div className="filter-pills" role="tablist" aria-label="Thread filters">
        {FILTERS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={filter === item.id}
            className={`filter-pill${filter === item.id ? " is-active" : ""}`}
            {...handle(inbox, { onClick: Inbox.E.FilterChanged({ filter: item.id }) })}
          >
            <span>{item.label}</span>
            <span className="filter-count">{counts[item.id]}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
