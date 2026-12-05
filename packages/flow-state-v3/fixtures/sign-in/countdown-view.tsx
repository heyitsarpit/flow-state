import { StrictMode, useEffect, useRef } from "react";
import { useActor, useActorByRef, useOnEmit, useView } from "../../src/react/index.ts";
import { SignIn, SignInMachine } from "./machines/sign-in.ts";
import { ResendCountdown } from "./sign-in-view.tsx";
import { screen } from "./told-app.ts";

/**
 * Reads the shared `screen` actor's cooldown schedule and renders {@link ResendCountdown}
 * directly over `useNow("1 second")` on the Story's virtual clock (`React O4`), reporting each
 * committed `data-resend-in` attribute via `onShown`.
 *
 * **When to use**
 *
 * In Story `render` steps advancing virtual time while checking `ResendCountdown` updates.
 */
export function CooldownView({ onShown }: { readonly onShown: (resendIn: string) => void }) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const actor = useActorByRef(screen, {});
  const state = useView(actor, (s) => s.state);

  const dueAt = useView(actor, (s) => {
    const cooldown = s.schedules.cooldown;

    return cooldown !== undefined && "dueAt" in cooldown ? cooldown.dueAt : 0;
  });

  useEffect(() => {
    const root = rootRef.current;

    if (root === null) return;

    let last = "";

    const report = () => {
      const shown = root.querySelector("[data-resend-in]")?.getAttribute("data-resend-in") ?? null;

      if (shown !== null && shown !== last) {
        last = shown;
        onShown(shown);
      }
    };

    report();

    const observer = new MutationObserver(report);
    observer.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-resend-in"],
    });

    return () => observer.disconnect();
  }, [onShown]);

  return (
    <div ref={rootRef} data-sign-in-state={state}>
      <ResendCountdown dueAt={dueAt} />
    </div>
  );
}

function VerifiedListener({
  phase,
  onSignedIn,
}: {
  readonly phase: "idle" | "email" | "code";
  readonly onSignedIn: (email: string) => void;
}) {
  const actor = useActor(SignInMachine);

  useOnEmit(actor, { SignedIn: ({ email }) => onSignedIn(email) });

  useEffect(() => {
    if (phase === "email") {
      actor.send(SignIn.E.Email({ email: "ada@example.com" }));
    } else if (phase === "code") {
      actor.send(SignIn.E.Code({ code: "123456" }));
    }
  }, [actor, phase]);

  const state = useView(actor, (s) => s.state);

  return <span data-sign-in-state={state} />;
}

/**
 * Wraps local sign-in emit handling in React `StrictMode` so verifying a code delivers
 * `SignedIn` exactly once (`React O3`).
 *
 * **When to use**
 *
 * In Story `render` steps verifying `StrictMode` emit deduplication on sign-in.
 */
export function StrictVerifiedSignIn({
  phase,
  onSignedIn,
}: {
  readonly phase: "idle" | "email" | "code";
  readonly onSignedIn: (email: string) => void;
}) {
  return (
    <StrictMode>
      <VerifiedListener phase={phase} onSignedIn={onSignedIn} />
    </StrictMode>
  );
}
