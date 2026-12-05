import { defineBannedGlobalRule } from "../../shared/banned-globals.ts";

/** Ban ambient wall-clock and monotonic globals (`Date`, `performance`) in deterministic scopes. */
export const noClockRule = defineBannedGlobalRule({
	description: "No Date or performance.",
	message: "Use Effect's Clock or DateTime, or an injected clock, so runs reproduce deterministically.",
	globals: ["Date", "performance"],
	properties: [],
});
