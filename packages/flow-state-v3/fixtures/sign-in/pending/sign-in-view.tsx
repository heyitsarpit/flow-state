import { useActor, useNow, useOnEmit, useView } from "../../../src/react/index.ts";
import { SignIn, SignInMachine } from "../machines/sign-in.ts";

/**
 * The sign-in screen: an email, then a code, with "Resend code in Ns" counted down to the resend
 * cooldown's end on the Runtime Clock; a verified code tells the page once who signed in.
 *
 * **When to use**
 *
 * As the page's sign-in route, inside a FlowProvider whose app holds the sign-in screen.
 *
 * **Details**
 *
 * The countdown reads time through `useNow`, never `Date.now`, so a Story or a frame controls it.
 */
export function SignInScreen({ onSignedIn }: { readonly onSignedIn: (email: string) => void }) {
  const screen = useActor(SignInMachine);

  useOnEmit(screen, { SignedIn: ({ email }) => onSignedIn(email) });

  const now = useNow("1 second");
  const state = useView(screen, (s) => s.state);
  const notice = useView(screen, (s) => s.memory.notice);
  const cooldown = useView(screen, (s) => s.schedules.cooldown);

  const resendIn =
    cooldown !== undefined && "dueAt" in cooldown
      ? Math.max(0, Math.ceil((cooldown.dueAt - now) / 1000))
      : 0;

  return (
    <form
      data-state={state}
      data-resend-in={resendIn}
      onSubmit={(event) => {
        event.preventDefault();
        const field = event.currentTarget.elements.namedItem("entry");

        if (field instanceof HTMLInputElement)
          screen.send(
            state === "EMAIL"
              ? SignIn.E.Email({ email: field.value })
              : SignIn.E.Code({ code: field.value }),
          );
      }}
    >
      <input name="entry" aria-label={state === "EMAIL" ? "email" : "code"} />
      <p>{notice}</p>
      <button type="button" disabled={resendIn > 0} onClick={() => screen.send(SignIn.E.Resend())}>
        {resendIn > 0 ? `Resend code in ${String(resendIn)}s` : "Resend code"}
      </button>
    </form>
  );
}
