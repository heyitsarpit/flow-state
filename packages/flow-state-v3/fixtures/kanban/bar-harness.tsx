import { StrictMode, Suspense, useEffect, useRef, useState } from "react";
import { useActor, useOnEmit, useView } from "../../src/react/index.ts";
import { ChecklistBar } from "./board-view.tsx";
import { CardMenu, CardMenuMachine } from "./machines/card-menu.ts";

// A suspended Thenable held once so React Suspense commits fallback cleanly while `open` is false.
// oxlint-disable-next-line unicorn/no-thenable -- React Suspense requires a thenable to suspend rendering
const neverResolved: PromiseLike<never> = { then: () => neverResolved };

function Gate({ open }: { readonly open: boolean }) {
  if (!open) {
    // oxlint-disable-next-line lint-bomb/no-throw-in-core -- React Suspense boundary waits on the pending Thenable until `open` flips true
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

/**
 * View-owned card priority harness: listens for `Prioritized` emits and updates props passed to
 * {@link CardMenuMachine} so asking for `"high"` succeeds once and refuses a second ask with
 * `AlreadySet` (`React O2, O3`).
 *
 * **When to use**
 *
 * In Story `render` steps verifying view-owned priority updates over local actor props.
 */
export function CardMenuPriorityHarness({
  stepPhase,
  onAsked,
}: {
  readonly stepPhase: 0 | 1 | 2;
  readonly onAsked: (level: string) => void;
}) {
  const [priority, setPriority] = useState<"low" | "medium" | "high">("medium");

  const menu = useActor(CardMenuMachine, {
    input: { card: "c1", board: "roadmap", workspace: "ws" },
    props: { triggers: ["menu-btn"], priority },
  });

  useOnEmit(menu, {
    Prioritized: ({ level }) => {
      onAsked(level);
      setPriority(level);
    },
  });

  useEffect(() => {
    if (stepPhase === 1) {
      menu.send(CardMenu.E.Open({ trigger: "menu-btn" }));
      menu.send(CardMenu.E.Priority({ level: "high" }));
    } else if (stepPhase === 2) {
      menu.send(CardMenu.E.Priority({ level: "high" }));
    }
  }, [menu, stepPhase]);

  const currentPriority = useView(menu, (s) => s.props.priority);

  return <span data-priority={currentPriority} />;
}

/**
 * Card menu harness exercising `Focus` delivery restoring button focus via `ownerDocument`,
 * turn-ordered `Chose` + `Focus`, changed emit handler names preserving owed emits, and fault
 * isolation when `Chose` throws while `Focus` still runs (`React O3`, `Changes R19`, `Host I4`).
 *
 * **When to use**
 *
 * In Story `render` steps driven cleanly through `action` phases without host DOM global leaks.
 */
export function CardMenuEmitHarness({
  action,
  narrowOnClose,
  throwOnChose,
  onEvent,
  onFocusCheck,
}: {
  readonly action: "idle" | "open" | "escape" | "rename";
  readonly narrowOnClose: boolean;
  readonly throwOnChose: boolean;
  readonly onEvent: (entry: string) => void;
  readonly onFocusCheck: (focused: boolean) => void;
}) {
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const [renderTag, setRenderTag] = useState("initial");

  const menu = useActor(CardMenuMachine, {
    input: { card: "c1", board: "roadmap", workspace: "ws" },
    props: { triggers: ["menu-btn"] },
  });

  const isOpen = useView(menu, (s) => s.state.startsWith("OPEN"));

  useEffect(() => {
    if (action === "open") {
      setRenderTag("opened");
      menu.send(CardMenu.E.Open({ trigger: "menu-btn" }));
    } else if (action === "escape") {
      setRenderTag("closed");
      menu.send(CardMenu.E.Close({ reason: "escape" }));
    } else if (action === "rename") {
      setRenderTag("renamed");
      menu.send(CardMenu.E.Choose({ item: "rename" }));
    }
  }, [menu, action]);

  const baseHandlers = {
    Chose: ({ item }: { readonly item: string }) => {
      onEvent(`Chose:${item}@${renderTag}`);

      if (throwOnChose) {
        // oxlint-disable-next-line lint-bomb/no-throw-in-core -- intentional emit handler fault under Changes R19 isolation check
        throw new Error("handler boom");
      }
    },
    Focus: ({ trigger }: { readonly trigger: string }) => {
      onEvent(`Focus:${trigger}@${renderTag}`);
      btnRef.current?.focus();
      onFocusCheck(
        btnRef.current !== null && btnRef.current.ownerDocument.activeElement === btnRef.current,
      );
    },
  };

  useOnEmit(
    menu,
    narrowOnClose && !isOpen
      ? { ...baseHandlers, Prioritized: () => onEvent(`Prioritized@${renderTag}`) }
      : baseHandlers,
  );

  return (
    <div>
      <button ref={btnRef} type="button" data-trigger="menu-btn">
        Card menu
      </button>
      {isOpen ? <ul data-open="true" /> : null}
    </div>
  );
}
