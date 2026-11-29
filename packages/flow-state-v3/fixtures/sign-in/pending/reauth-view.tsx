import { useActorByRef, useOnEmit } from "../../../src/react/index.ts";
import { elif } from "../told-app.ts";

/**
 * The banner above a signed-in page: Elif's session asks her to sign in again from its `REAUTH`
 * step, says when that passed, and says why it signed out.
 *
 * **When to use**
 *
 * Inside a FlowProvider whose app holds Elif's session.
 *
 * **Details**
 *
 * The sign-in-again step is a subroutine of the session: its emits are heard under its slot's name.
 */
export function ReauthBanner({
  onAsk,
  onPassed,
  onSignedOut,
}: {
  readonly onAsk: () => void;
  readonly onPassed: (email: string) => void;
  readonly onSignedOut: (why: string) => void;
}) {
  const session = useActorByRef(elif, {});

  useOnEmit(session, {
    SignedOut: ({ why }) => onSignedOut(why),
    REAUTH: { AskAgain: () => onAsk(), Passed: ({ email }) => onPassed(email) },
  });

  return <aside data-session="mounted" />;
}
