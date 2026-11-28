import { Option, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { switchedOn } from "../switches.ts";
import type { RuntimeCut } from "../../src/host/inspect.ts";
import type { StoryRun } from "../../src/host/testing/index.ts";
import {
  idleWithoutPing,
  pingedInTime,
  pingsWithoutLive,
  proofWithoutPosition,
  registrationChurn,
  valuesWhileDown,
} from "../../fixtures/chat/stories/inspection.ts";
import { chatPresenceAndReplyStory } from "../../fixtures/chat/streams/chat-stream-stories.ts";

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
  // Moved out (see @task.V3.T49's hand-over): a value a released connection still yields never
  // reaches the Runtime, which interrupts the call before its next pull.
  it.skipIf(!switchedOn("FLOW_MOVED_OUT"))(
    "Inspection R14: ValuesWhileDown is listed on the messages session with one record",
    async () => {
      const run = await valuesWhileDown.run();

      expect(flagsOf(run.checkpoints.flagged.inspection)).toContain("ValuesWhileDown");
      expect(flagRecords(run, "ValuesWhileDown").length).toBe(1);
    },
  );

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

  // Moved out (see @task.V3.T49's hand-over): the reply's session has ended by the run's end, so no
  // cut lists it; the flag needs each delivery's fills field compared before and after.
  it.skipIf(!switchedOn("FLOW_MOVED_OUT"))(
    "Inspection R14: FillsUntouched flags the reply, whose chunks handler never writes its fills field",
    async () => {
      const run = await chatPresenceAndReplyStory.run();

      expect(flagsOf(run.end.inspection)).toContain("FillsUntouched");
    },
  );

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
