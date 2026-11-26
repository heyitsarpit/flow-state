import { defineBannedGlobalRule } from "../../shared/banned-globals.ts";

/** Ban ambient randomness (`Math.random`, `crypto`) in deterministic scopes. */
export const noEntropyRule = defineBannedGlobalRule({
	description: "No Math.random or crypto.",
	message: "Use Effect's Random service or an injected seeded generator so runs reproduce deterministically.",
	globals: ["crypto"],
	properties: [["Math", "random"]],
});
