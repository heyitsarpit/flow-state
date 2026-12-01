import { Option } from "effect";
import { Component, type ReactNode } from "react";
import type { Snapshot } from "../../../src/index.ts";
import { useActorByRef, useView } from "../../../src/react/index.ts";
import type { SearchPage } from "../machines/search-page.ts";
import { page } from "../results-app.ts";

// Module-level selector identity reused across renders so `WeakMap` caches failure per snapshot.
const pageTitleOrFail = (snap: Snapshot<typeof SearchPage>) => {
  if (snap.memory.page === 3) {
    // oxlint-disable-next-line lint-bomb/no-throw-in-core -- intentional selector error under React O5 error-boundary cache check
    throw new Error("Page 3 unavailable");
  }

  return `${snap.memory.q}:${String(snap.memory.page)}`;
};

class PageErrorBoundary extends Component<
  { readonly resetKey: number; readonly children: ReactNode },
  { readonly resetKey: number; readonly message: Option.Option<string> }
> {
  // oxlint-disable-next-line lint-bomb/no-classes -- React error boundaries require getDerivedStateFromError on a class component
  constructor(props: { readonly resetKey: number; readonly children: ReactNode }) {
    super(props);
    this.state = { resetKey: props.resetKey, message: Option.none() };
  }

  static getDerivedStateFromError(error: Error) {
    return { message: Option.some(error.message) };
  }

  static getDerivedStateFromProps(
    props: { readonly resetKey: number },
    state: { readonly resetKey: number; readonly message: Option.Option<string> },
  ) {
    return props.resetKey !== state.resetKey
      ? { resetKey: props.resetKey, message: Option.none() }
      : null;
  }

  override render() {
    return Option.isNone(this.state.message) ? (
      this.props.children
    ) : (
      <span role="alert">{this.state.message.value}</span>
    );
  }
}

function PageTitle() {
  const results = useActorByRef(page, {});
  const title = useView(results, pageTitleOrFail);

  return <span data-page-title={title}>{title}</span>;
}

/**
 * Shared `SearchPage` reader wrapped in an error boundary whose `resetKey` resets fallback state
 * while the actor's snapshot object stays unchanged (`React O5`).
 *
 * **When to use**
 *
 * In Story `render` steps checking `useView` selector-failure caching across resets and moves.
 */
export function PageBoundary({ resetKey }: { readonly resetKey: number }) {
  return (
    <PageErrorBoundary resetKey={resetKey}>
      <PageTitle />
    </PageErrorBoundary>
  );
}
