import { StrictMode, Suspense } from "react";
import { ChecklistBar } from "../board-view.tsx";

// A suspended Thenable held once so React Suspense commits fallback cleanly while `open` is false.
// oxlint-disable-next-line unicorn/no-thenable -- React Suspense requires a thenable to suspend rendering
const neverResolved: PromiseLike<never> = { then: () => neverResolved };

function Gate({ open }: { readonly open: boolean }) {
  if (!open) {
    // oxlint-disable-next-line lint-bomb/no-throw-in-core -- React Suspense boundary waits on the pending Promise until `open` flips true
    throw neverResolved;
  }

  return null;
}

/**
 * Wraps the board's {@link ChecklistBar} behind a controllable suspension gate, unmount switch, and
 * optional React `StrictMode` for `Story.render` emits-after-commit runs.
 *
 * **When to use**
 *
 * In Story `render` steps checking pre-commit suspension, commit ordering, and unmount cleanup.
 */
export function SuspendedChecklist({
  open,
  showBar,
  strict,
  cards,
  onChecked,
}: {
  readonly open: boolean;
  readonly showBar: boolean;
  readonly strict: boolean;
  readonly cards: ReadonlyArray<string>;
  readonly onChecked: (text: string, keys: ReadonlyArray<string>) => void;
}) {
  const tree = showBar ? (
    <Suspense fallback={<span data-bar="suspended" />}>
      <ChecklistBar cards={cards} onChecked={onChecked} />
      <Gate open={open} />
    </Suspense>
  ) : (
    <span data-bar="unmounted" />
  );

  return strict ? <StrictMode>{tree}</StrictMode> : tree;
}
