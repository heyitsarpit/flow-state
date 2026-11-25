// A plant that changes no line is a stale fault, never an ordinary miss: its edits leave the file's
// text as it was, so its targets cannot catch it and the runner must say so apart. Red until the
// runner tells it apart; the build wires this file into `nub run faults` beside verdict.test.ts.
//
//   node --experimental-strip-types tools/faults/plant.test.ts
import assert from "node:assert/strict";
import { applyEdits } from "./verdict.ts";

const text = "const a = 1;\nconst b = 2;\n";

// An edit that replaces a text with itself plants nothing.
assert.equal(applyEdits(text, [{ find: "const a = 1;", replace: "const a = 1;" }]), undefined, "a plant whose edit replaces a text with itself is stale");

// Two edits that undo each other plant nothing either.
assert.equal(
  applyEdits(text, [
    { find: "const a = 1;", replace: "const a = 9;" },
    { find: "const a = 9;", replace: "const a = 1;" },
  ]),
  undefined,
  "a plant whose edits leave the text unchanged is stale",
);

// A real plant still applies.
assert.equal(applyEdits(text, [{ find: "const a = 1;", replace: "const a = 2;" }]), "const a = 2;\nconst b = 2;\n");

console.log("plant: ok");
