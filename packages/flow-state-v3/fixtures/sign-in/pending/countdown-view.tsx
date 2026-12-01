import { useActorByRef, useNow, useView } from "../../../src/react/index.ts";
import { screen } from "../told-app.ts";

/**
 * Reads the shared `screen` actor's cooldown schedule alongside `useNow("1 second")` inside a
 * Story's virtual clock (`React O4`).
 *
 * **When to use**
 *
 * In Story `render` steps advancing virtual time while checking `useNow` countdown updates.
 */
export function CooldownView() {
  const actor = useActorByRef(screen, {});
  const state = useView(actor, (s) => s.state);

  const dueAt = useView(actor, (s) => {
    const cooldown = s.schedules.cooldown;

    return cooldown !== undefined && "dueAt" in cooldown ? cooldown.dueAt : 0;
  });

  const now = useNow("1 second");

  const seconds = now === null || dueAt === 0 ? 0 : Math.max(0, Math.ceil((dueAt - now) / 1000));

  return (
    <div data-sign-in-state={state} data-now={now === null ? "none" : String(now)}>
      <span data-cooldown={String(seconds)}>{seconds}</span>
    </div>
  );
}
