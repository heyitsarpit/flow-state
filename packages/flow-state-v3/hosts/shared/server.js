// One request's capture: for each boundary named, its note and its badge written as given.
import { dehydrate } from "flow-state-v3/server";
import { badgeOf, Badge, Note, noteOf, serverSetup } from "./app.js";

export const capture = (texts) =>
  dehydrate(
    serverSetup,
    (runtime) => {
      for (const [name, text] of Object.entries(texts)) {
        runtime.ensureActor(noteOf(name)).send(Note.E.Write({ text }));
        runtime.ensureActor(badgeOf(name)).send(Badge.E.Write({ text }));
      }
    },
    { within: "1 second" },
  );
