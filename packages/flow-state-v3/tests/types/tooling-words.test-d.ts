/* oxlint-disable flow-state/paired-refusals -- limit pins: each exact positive is its own line, which the build makes compile */
import type { Exit, Option } from "effect";
import { describe, expectTypeOf, it } from "vite-plus/test";
import { Pager, PagerMachine } from "../../fixtures/search/machines/pager.ts";
import {
  type Cell,
  type Clear,
  type Image,
  type MachineStory,
  pairSweep,
  type Samples,
  samplesOf,
  Story,
  type StoryRun,
  type TabOpen,
} from "../../src/host/testing/index.ts";
import type { FlowError } from "../../src/index.ts";

// The test tooling's public words that change (@convention.public-types PT7), each pinned
// two-sided. A limit pin's positive cannot type before its build; the build deletes the directive.

const pager = Story.machine(PagerMachine, {
  id: "types/pager",
  props: { total: 95, size: 20 },
  runRules: [],
});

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

    expectTypeOf<MachineStory<never, typeof Pager>>().toExtend<Given>();
    // @ts-expect-error Types R15: a run is not a Story
    expectTypeOf<StoryRun>().toExtend<Given>();
  });
});

declare const samples: Samples;

describe("the pair sweep reports its sequences (Records R13)", () => {
  it("pairSweep takes a least depth and returns the cells beside the sequences' report, with no annotation", () => {
    const result = pairSweep(samples, {
      properties: [],
      seeds: [],
      stopAt: [],
      depth: 5,
    });

    const { cells, sequences } = result;

    expectTypeOf(cells).toEqualTypeOf<ReadonlyArray<Cell>>();
    expectTypeOf(sequences.depths).toEqualTypeOf<
      ReadonlyArray<{ readonly depth: number; readonly summaries: number }>
    >();
    // @ts-expect-error Types R15: the depth is a number, not a word
    void pairSweep(samples, { properties: [], seeds: [], stopAt: [], depth: "deep" });
  });
});

declare const run: StoryRun;

describe("a Story keeps its Runtime disposals' Exits (Stories R5)", () => {
  // On the run, not on its end: the end is a Cut, a checkpoint's type, and only the run disposes.
  it("the run holds one Exit per disposeRuntime step, in order, as dispose() answered each", () => {
    expectTypeOf(run.disposals).toEqualTypeOf<ReadonlyArray<Exit.Exit<void, FlowError>>>();
    // @ts-expect-error Types R15: a checkpoint's cut carries no disposal
    void run.end.disposals;
  });
});

describe("a run's committed cuts and clears (Records I20)", () => {
  it("an Image names its step, its tab's open and the two digests; a Clear its step, its open and when it was answered", () => {
    expectTypeOf<Image>().toEqualTypeOf<{
      readonly step: number;
      readonly tab: TabOpen;
      readonly image: string;
      readonly stored: string;
    }>();
    expectTypeOf<Clear>().toEqualTypeOf<{
      readonly tab: TabOpen;
      readonly step: number;
      readonly answered: Option.Option<number>;
    }>();
    // @ts-expect-error Records I20: an image's digests are text, not a store
    expectTypeOf<Image["stored"]>().toEqualTypeOf<ReadonlyMap<string, string>>();
  });
});
