import { entry } from "../../entry.ts";
import { coreOf, observeCore, type Surface } from "../surface.ts";

/**
 * Observes a Surface's declarations and firings from now on.
 *
 * **When to use**
 *
 * To read what a screen declares (each Connection: actor, renderer, prop, element, what it sends)
 * and to hear each gesture's send (each Fired record, with its origin).
 *
 * **Details**
 *
 * A live Surface registers only the refs that attach after the first `observe`: attach it before
 * the UI mounts. A frame Surface always registers.
 */
export const observe = entry("observe", (surface: Surface) => observeCore(coreOf(surface)));
