import { Effect } from "effect";
import { describe, expect, it } from "vite-plus/test";
import {
  type Cut,
  forkReloads,
  type Reload,
  Step,
  type Scripted,
  type StoryRun,
  Story,
} from "../../src/host/testing/index.ts";
import { slices } from "../rules/sweep.ts";
import { Evidence, StepData, TraceRecord, WorldWord } from "../../src/host/internals.ts";
import { account, bankSetup } from "../../fixtures/transfers/app.ts";
import { Transfers } from "../../fixtures/transfers/machines/transfers.ts";
import { PromiseBank } from "../../fixtures/transfers/stories/promise-bank.ts";
import { runRules } from "../../fixtures/rules.ts";

// What a cut shows, read once it is taken.
const seen = (cut: Cut) => ({
  now: cut.now,
  inspection: cut.inspection,
  records: cut.records,
  calls: cut.calls,
});

// What a run shows, the parts a fork could get wrong: everything it recorded and every cut.
const shown = (run: StoryRun<string>) => ({
  evidence: run.evidence,
  trace: run.trace,
  checkpoints: Object.entries(run.checkpoints).map(([name, cut]) => [name, seen(cut)]),
  end: seen(run.end),
});

// FLOW_STATE_ALLOW_UNKNOWN: a rejected run's reason is untyped until it is printed.
const failed = (fault: unknown) => ({ failed: String(fault) });

const words = (story: Scripted<string>) =>
  story.steps.flatMap((step) => (StepData.$is("world")(step) ? step.words : []));

// The median-length Story with each kind of world a reload must carry over: a held call, a held write,
// the network down, a reload of its own, and time passed, so a fork opens at the saved time.
const kinds: ReadonlyArray<(story: Scripted<string>) => boolean> = [
  (s) => words(s).some((w) => WorldWord.$is("wire")(w) && w.word === "hold"),
  (s) => words(s).some((w) => WorldWord.$is("storage")(w) && w.word === "hold"),
  (s) => words(s).some((w) => WorldWord.$is("network")(w) && w.word === "offline"),
  (s) => s.steps.some(StepData.$is("reload")),
  (s) => s.steps.some(StepData.$is("advance")),
];

const chosen = [
  ...new Set(
    kinds.flatMap((kind) => {
      const sorted = slices.rest.filter(kind).toSorted((a, b) => a.steps.length - b.steps.length);

      return sorted.slice(sorted.length >> 1, (sorted.length >> 1) + 1);
    }),
  ),
];

const reloads: ReadonlyArray<Reload> = [
  Step.reload({ reattach: true, inflight: "abort" }),
  Step.reload({ reattach: true, inflight: "land" }),
  Step.reload({ reattach: false, inflight: "abort" }),
];

const marked = Step.checkpoint({ name: "~reloaded" });

describe("A reload forked from a saved world", () => {
  it("covers a held call, a held write, the network down, a reload and time passed", () => {
    expect(kinds.every((kind) => chosen.some(kind))).toBe(true);
  });

  for (const story of chosen)
    it(`${story.id}: at every position and in each reload mode, gives the run a replay from boot gives (Stories R18, I23)`, async () => {
      const forks: Array<unknown> = [];
      const replays: Array<unknown> = [];

      const own = await Effect.runPromise(
        forkReloads(story, (at, fork) =>
          Effect.forEach(
            reloads,
            (reload) =>
              fork(reload, [marked, ...story.steps.slice(at)]).pipe(
                Effect.match({ onSuccess: shown, onFailure: failed }),
                Effect.map(
                  (seen) =>
                    void forks.push({
                      at,
                      reload: `${reload.reattach} ${reload.inflight}`,
                      seen,
                    }),
                ),
              ),
            { concurrency: 1, discard: true },
          ),
        ),
      );

      for (let at = 0; at <= story.steps.length; at += 1)
        for (const reload of reloads) {
          const steps = story.steps.toSpliced(at, 0, reload, marked);

          // oxlint-disable-next-line no-await-in-loop -- one run at a time: each replay is its own world
          const seen = await story.run({ steps }).then(shown, failed);

          replays.push({ at, reload: `${reload.reattach} ${reload.inflight}`, seen });
        }

      expect(forks).toEqual(replays);
      expect(shown(own)).toEqual(shown(await story.run()));
    });
});

describe("a forked reload drains as a run does (Stories R5, R18)", () => {
  it("Stories R5, R18: a reload forked before a send through a Promise SDK ends that send inside its own step (wrong ending: the fork steps synchronously and drops the ending)", async () => {
    const story = Story.app(bankSetup, {
      id: "http/promise-fork",
      fixtures: [PromiseBank],
      runRules,
    })
      .ensure(account)
      .send(account, Transfers.E.Send({ transferId: "t1", cents: 1 }))
      .checkpoint("sent");

    const reload = Step.reload({ reattach: true, inflight: "abort" });
    const forked: Array<ReadonlyArray<string>> = [];

    await Effect.runPromise(
      forkReloads(story, (at, fork) =>
        at === 1
          ? Effect.map(fork(reload, story.steps.slice(at)), (run) => {
              const sendStep = run.steps.findIndex(StepData.$is("send"));
              const where = (step: number) => (step === sendStep ? "in" : "after");

              forked.push(
                run.trace.events.flatMap((e) =>
                  TraceRecord.$is("Runtime")(e.record) && Evidence.$is("Ended")(e.record.evidence)
                    ? [`${e.record.evidence.channel} ${where(e.step)} the send`]
                    : [],
                ),
              );
            })
          : Effect.void,
      ),
    );

    expect(forked).toEqual([["success in the send"]]);
  });
});
