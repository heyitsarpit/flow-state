/* oxlint-disable flow-state/paired-refusals -- limit pins: each exact positive is its own line, which the build makes compile */
import type { Exit, Option } from "effect";
import { describe, expectTypeOf, it } from "vite-plus/test";
import { Pager, PagerMachine } from "../../fixtures/search/machines/pager.ts";
import {
  type MachineStory,
  pairSweep,
  type Samples,
  samplesOf,
  Story,
  type StoryRun,
} from "../../src/host/testing/index.ts";
import type { FlowError } from "../../src/index.ts";

// The test tooling's public words that change (@convention.public-types PT7), each pinned
// two-sided. A limit pin's positive cannot type before its build; the build deletes the directive.

const pager = Story.machine(PagerMachine, { id: "types/pager", props: { total: 95, size: 20 } });

// Props samples as a fixture writes them, typed from the definition with no annotation at the word.
const patches: ReadonlyArray<Partial<typeof Pager.Props.Type>> = [{ size: 1 }, { total: 0 }];

describe("a props patch is a sample (Stories R3, Types R15)", () => {
  it("the machine Story's props word takes the actor's own patch type", () => {
    void pager.props(patches[0] ?? {});
    // @ts-expect-error Types R15: a patch value of the wrong type is refused
    void pager.props({ size: "twenty" });
    // @ts-expect-error Types R15: a prop the definition lacks is refused
    void pager.props({ rows: 3 });
  });

  it("samplesOf takes a machine Story, so its props steps are samples a generated run draws", () => {
    type Given = Parameters<typeof samplesOf>[0]["story"];

    // @ts-expect-error not built yet: samplesOf takes a machine Story (tests/pending/host/tooling.test.ts, props row)
    expectTypeOf<MachineStory<never, typeof Pager>>().toExtend<Given>();
    // @ts-expect-error Types R15: a run is not a Story
    expectTypeOf<StoryRun>().toExtend<Given>();
  });
});

declare const samples: Samples;

describe("the pair sweep reports its sequences (Records R13)", () => {
  it("pairSweep takes a least depth and returns the cells beside the sequences' report", () => {
    const result = pairSweep(samples, {
      properties: [],
      seeds: [],
      stopAt: [],
      // @ts-expect-error not built yet: the least depth of the sequence sweep (tests/pending/host/sequences.test.ts)
      depth: 5,
    });

    // @ts-expect-error not built yet: the sequences' depths, each with its distinct summaries
    expectTypeOf(result.sequences.depths).toEqualTypeOf<
      ReadonlyArray<{ readonly depth: number; readonly summaries: number }>
    >();
    // @ts-expect-error Types R15: the depth is a number, not a word
    void pairSweep(samples, { properties: [], seeds: [], stopAt: [], depth: "deep" });
  });
});

declare const run: StoryRun;

describe("a Story keeps its Runtime disposal's Exit (Stories R5)", () => {
  it("the run's end holds the Exit dispose() answered, none when the Story never disposed the Runtime", () => {
    // @ts-expect-error not built yet: the disposal's Exit at the run's end (tests/pending/host/tooling.test.ts)
    expectTypeOf(run.end.disposal).toEqualTypeOf<Option.Option<Exit.Exit<void, FlowError>>>();
    // @ts-expect-error Types R15: the Exit is read, never written
    run.end.disposal = undefined;
  });
});
