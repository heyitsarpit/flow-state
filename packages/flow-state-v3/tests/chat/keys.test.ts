import { describe, expect, it } from "vite-plus/test";
import { general } from "../../fixtures/chat/app.ts";
import { newDeleteAfterReload } from "../../fixtures/chat/stories/usual.ts";
import { ChatMessages } from "../../fixtures/chat/domain/messages-domain.ts";
import { Messages } from "../../fixtures/chat/domain/messages-server.ts";
import { played } from "../rules/played.ts";

// Operations R1 and I16: the Attempt id is the idempotency key, and an id minted in one boot is
// minted by no other, so a write after a reload never reuses a key the server saw before it.

describe("idempotency keys across boots (Operations R1, I16)", () => {
  it("Operations R1, I16, T4.7: a new delete after a reload carries a key no earlier delete carried; each delete's tombstone leaves the history empty", async () => {
    const run = await played(newDeleteAfterReload);
    const keys = run.checkpoints.deleted.read(Messages.remove).map((c) => c.input.key);
    const snapshot = run.checkpoints.deleted.read(general);

    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
    expect(
      snapshot === undefined
        ? undefined
        : ChatMessages.history.get(snapshot, { thread: "general" })?.pages.flat(),
    ).toEqual([]);
  });
});
