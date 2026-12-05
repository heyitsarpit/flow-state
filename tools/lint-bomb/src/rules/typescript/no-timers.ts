import { defineBannedGlobalRule } from "../../shared/banned-globals.ts";

/** Ban ambient timer and microtask globals (`setTimeout`, `clearTimeout`, `setInterval`, `queueMicrotask`). */
export const noTimersRule = defineBannedGlobalRule({
	description: "No setTimeout, clearTimeout, setInterval or queueMicrotask.",
	message: "Use Effect's Clock, Schedule, or Effect.sleep instead of ambient timers so runs stay deterministic and testable.",
	globals: ["setTimeout", "clearTimeout", "setInterval", "queueMicrotask"],
	properties: [],
});
