import { Option } from "effect";
import { Component, type ReactNode, useEffect } from "react";
import type { Snapshot } from "../../../src/index.ts";
import { useActor, useActorByRef, useOnEmit, useView } from "../../../src/react/index.ts";
import { Pager, PagerMachine } from "../machines/pager.ts";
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

function InlinePageTitle({ onEvaluate }: { readonly onEvaluate: () => void }) {
  const results = useActorByRef(page, {});

  // Intentionally inline closure per render so every boundary reset allocates a new selector key.
  const title = useView(results, (snap) => {
    onEvaluate();

    if (snap.memory.page === 3) {
      // oxlint-disable-next-line lint-bomb/no-throw-in-core -- intentional inline selector failure under React O5
      throw new Error("Inline page 3 failure");
    }

    return `${snap.memory.q}:${String(snap.memory.page)}`;
  });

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

/**
 * Shared `SearchPage` reader using a fresh inline selector each render, proving boundary resets
 * re-evaluate inline selectors rather than reading another key's cache (`React O5`).
 *
 * **When to use**
 *
 * In Story `render` steps proving inline selector closures are not coalesced in cache.
 */
export function InlinePageBoundary({
  resetKey,
  onEvaluate,
}: {
  readonly resetKey: number;
  readonly onEvaluate: () => void;
}) {
  return (
    <PageErrorBoundary resetKey={resetKey}>
      <InlinePageTitle onEvaluate={onEvaluate} />
    </PageErrorBoundary>
  );
}

/**
 * Mounts {@link PagerMachine} to verify page shrinking moves to the last page once after commit
 * and `Announce` delivers `PageChanged` even when no snapshot changed (`React O2, O3`, `Host R3`).
 *
 * **When to use**
 *
 * In Story `render` steps verifying pager prop shrinking and snapshot-unchanged emit delivery.
 */
export function ShrinkAndRepeatPager({
  total,
  moveTo,
  announceTick,
  onPage,
}: {
  readonly total: number;
  readonly moveTo: Option.Option<number>;
  readonly announceTick: number;
  readonly onPage: (page: number, offset: number) => void;
}) {
  const pager = useActor(PagerMachine, { props: { total, size: 10 } });
  const current = useView(pager, (s) => s.memory.page);

  useOnEmit(pager, { PageChanged: ({ page: nextPage, offset }) => onPage(nextPage, offset) });

  useEffect(() => {
    if (Option.isSome(moveTo)) {
      pager.send(Pager.E.Go({ page: moveTo.value }));
    }
  }, [pager, moveTo]);

  useEffect(() => {
    if (announceTick > 0) {
      pager.send(Pager.E.Announce());
    }
  }, [pager, announceTick]);

  return <span data-pager={String(current)} />;
}

function InvalidPager() {
  const pager = useActor(PagerMachine, { props: { total: 10, size: 0 } });
  const shown = useView(pager, (s) => s.memory.page);

  return <span>{shown}</span>;
}

/**
 * Renders {@link PagerMachine} with an invalid `size: 0` inside an error boundary, proving
 * `PropsRefused` throws in render to the boundary with zero actors created (`React O2`).
 *
 * **When to use**
 *
 * In Story `render` steps checking schema refusal on invalid render props.
 */
export function BadPropsPagerBoundary() {
  return (
    <PageErrorBoundary resetKey={0}>
      <InvalidPager />
    </PageErrorBoundary>
  );
}
