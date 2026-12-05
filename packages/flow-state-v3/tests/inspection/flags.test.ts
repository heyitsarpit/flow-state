import { Option, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import type { RuntimeCut } from "../../src/host/inspect.ts";
import type { StoryRun } from "../../src/host/testing/index.ts";
import {
  idleWithoutPing,
  pingedInTime,
  pingsWithoutLive,
  proofWithoutPosition,
  registrationChurn,
  valuesWhileDown,
} from "../../fixtures/chat/inspection.ts";
import { chatPresenceAndReplyStory } from "../../fixtures/chat/streams/chat-stream-stories.ts";
import { draftWipeVsClearStory } from "../../fixtures/draft/streams/ops-stream.ts";

// Stream session flags (Inspection R14, I10; Diagnostics O2): each set once when its condition
// first holds, kept for the session's life, with one evidence record; none changes a session.

const Session = Schema.Struct({
  operation: Schema.String,
  key: Schema.String,
  state: Schema.String,
  flags: Schema.Array(Schema.String),
});

const sessionsOf = (cut: RuntimeCut) =>
  Schema.decodeUnknownSync(Schema.Struct({ streams: Schema.Array(Session) }))(cut).streams;

const flagsOf = (cut: RuntimeCut) => sessionsOf(cut).flatMap((session) => session.flags);

const Flagged = Schema.Struct({ _tag: Schema.Literal("StreamFlagged"), flag: Schema.String });

const flagRecords = (run: StoryRun<string>, flag: string) =>
  run.evidence
    .flatMap((e) => Option.toArray(Schema.decodeUnknownOption(Flagged)(e)))
    .filter((record) => record.flag === flag);

describe("each flag is set by its condition, once (Inspection R14)", () => {
  it("Inspection R14: ValuesWhileDown: a value after Down in the feed's one pull is listed on the messages session with one record", async () => {
    const run = await valuesWhileDown.run();

    expect(flagsOf(run.checkpoints.flagged.inspection)).toContain("ValuesWhileDown");
    expect(flagRecords(run, "ValuesWhileDown").length).toBe(1);
  });

  for (const [flag, story] of [
    ["RegistrationChurn", registrationChurn],
    ["ProofWithoutPosition", proofWithoutPosition],
    ["PingsWithoutLive", pingsWithoutLive],
    ["IdleWithoutPing", idleWithoutPing],
  ] as const)
    it(`Inspection R14: ${flag} is listed on the messages session with one record`, async () => {
      const run = await story.run();

      expect(flagsOf(run.checkpoints.flagged.inspection)).toContain(flag);
      expect(flagRecords(run, flag).length).toBe(1);
    });

  it("Inspection R14: FillsUntouched flags the reply, whose chunks handler never writes its fills field, with one record when its session ends", async () => {
    const run = await chatPresenceAndReplyStory.run();

    expect(flagRecords(run, "FillsUntouched").length).toBe(1);
  });

  it("Inspection R14: the draft's ops feed, whose delivery writes its fills field, is released with no FillsUntouched record", async () => {
    const run = await draftWipeVsClearStory.run();

    expect(sessionsOf(run.checkpoints["wiped-on-release"].inspection)).toEqual([]);
    expect(flagRecords(run, "FillsUntouched")).toEqual([]);
  });

  it("Inspection R14: a feed live with a ping inside the idle time sets no flag", async () => {
    const run = await pingedInTime.run();

    expect(sessionsOf(run.checkpoints.quiet.inspection).length).toBeGreaterThan(0);
    expect(flagsOf(run.checkpoints.quiet.inspection)).toEqual([]);
  });
});

describe("a flag decides nothing (Inspection I10)", () => {
  it("Inspection I10: RegistrationChurn's session waits for its own released call; no second connection opens", async () => {
    const run = await registrationChurn.run();
    const states = sessionsOf(run.checkpoints.flagged.inspection).map((session) => session.state);

    expect(states).toEqual(["Waiting"]);
  });

  it("Inspection I10: PingsWithoutLive leaves the session connecting", async () => {
    const run = await pingsWithoutLive.run();
    const states = sessionsOf(run.checkpoints.flagged.inspection).map((session) => session.state);

    expect(states).toEqual(["Connecting"]);
  });
});
