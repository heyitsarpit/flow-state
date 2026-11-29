import { useRef } from "react";
import { useActor, useNow, useOnEmit, useView } from "../../src/react/index.ts";
import { SignIn, SignInMachine } from "./machines/sign-in.ts";

/**
 * "Resend code in Ns", counted down to the resend cooldown's end on the Runtime Clock.
 *
 * **When to use**
 *
 * Under the sign-in screen while its resend cools down.
 *
 * **Details**
 *
 * It reads time through `useNow`, never `Date.now`, so a Story or a frame controls it; before the
 * first view knows the time it says "soon".
 */
export function ResendCountdown({ dueAt }: { readonly dueAt: number }) {
  const now = useNow("1 second");

  if (now === null)
    return (
      <button type="button" disabled data-resend-in="soon">
        Resend code soon
      </button>
    );

  const left = Math.max(0, Math.ceil((dueAt - now) / 1000));

  return (
    <button type="button" disabled data-resend-in={left}>
      Resend code in {String(left)}s
    </button>
  );
}

/**
 * The sign-in screen: an email, then a code; while a resend cools down it shows the countdown
 * instead of the resend button; a verified code tells the page once who signed in.
 *
 * **When to use**
 *
 * As the page's sign-in route, inside a FlowProvider whose app holds the sign-in screen.
 */
export function SignInScreen({ onSignedIn }: { readonly onSignedIn: (email: string) => void }) {
  const screen = useActor(SignInMachine);
  const entry = useRef<HTMLInputElement>(null);

  useOnEmit(screen, { SignedIn: ({ email }) => onSignedIn(email) });

  const state = useView(screen, (s) => s.state);
  const notice = useView(screen, (s) => s.memory.notice);
  const cooldown = useView(screen, (s) => s.schedules.cooldown);

  return (
    <form
      data-state={state}
      onSubmit={(event) => {
        event.preventDefault();
        const value = entry.current?.value ?? "";

        screen.send(
          state === "EMAIL" ? SignIn.E.Email({ email: value }) : SignIn.E.Code({ code: value }),
        );
      }}
    >
      <input ref={entry} name="entry" aria-label={state === "EMAIL" ? "email" : "code"} />
      <p>{notice}</p>
      {cooldown !== undefined && "dueAt" in cooldown ? (
        <ResendCountdown dueAt={cooldown.dueAt} />
      ) : (
        <button type="button" onClick={() => screen.send(SignIn.E.Resend())}>
          Resend code
        </button>
      )}
    </form>
  );
}
