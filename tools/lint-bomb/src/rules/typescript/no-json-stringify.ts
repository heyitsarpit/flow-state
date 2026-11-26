import { defineBannedGlobalRule } from "../../shared/banned-globals.ts";

/** Ban `JSON.stringify`; use Schema codecs, `Schema.toEquivalence`, or Effect's formatter. */
export const noJsonStringifyRule = defineBannedGlobalRule({
	description: "No JSON.stringify.",
	message:
		"Not for equality or keys, files or display: use the value's Schema codec, Schema.toEquivalence, or Effect's formatter.",
	globals: [],
	properties: [["JSON", "stringify"]],
});
