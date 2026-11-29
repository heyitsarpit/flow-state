import { toasterStory, plain } from "../stories/toaster.ts";
import { Toaster } from "../machines/toaster.ts";
import { toaster } from "../ui-app.ts";

// The toaster under the time words and together (Stories R20, R21; catalog step 17): a toast
// shows for five seconds; a pressed toast is paused (Pressing) while the others run.

const E = Toaster.E;

/**
 * Two toasts shown at 0, "a" pressed: the next running deadline is "b"'s at 5 s, and "a" stays
 * paused with all five seconds left; with only "a" left, no running deadline remains.
 */
export const nextSkipsPaused = () =>
  toasterStory("kanban/toaster-next-paused")
    .send(toaster, plain("a"))
    .send(toaster, plain("b"))
    .send(toaster, E.Press({ id: "a" }))
    .advance({ next: { schedule: "expire" } })
    .checkpoint("b expired")
    .advance("1 hour")
    .checkpoint("an hour on");

/**
 * Only a pressed toast: `advance({ next })` finds no running deadline.
 */
export const nextNonePaused = () =>
  toasterStory("kanban/toaster-next-none")
    .send(toaster, plain("a"))
    .send(toaster, E.Press({ id: "a" }))
    .advance({ next: { schedule: "expire" } });

/**
 * The page is in the background for ten seconds: "a", due at 5 s, expires at the resume instant.
 */
export const suspendedExpiry = () =>
  toasterStory("kanban/toaster-suspended")
    .send(toaster, plain("a"))
    .advance("10 seconds", { suspended: true })
    .checkpoint("resumed");

/**
 * A toast shown and five seconds passing in one `together`: the show arrives first but runs only
 * once admission resumes, at 5 s, so its expiry is due at 10 s and it is still showing.
 */
export const showAndWaitTogether = () =>
  toasterStory("kanban/toaster-together")
    .together((inputs) => inputs.send(toaster, plain("a")).advance("5 seconds"))
    .checkpoint("after");

/**
 * The same two inputs as separate steps: the toast expires at 5 s.
 */
export const showThenWait = () =>
  toasterStory("kanban/toaster-apart")
    .send(toaster, plain("a"))
    .advance("5 seconds")
    .checkpoint("after");
