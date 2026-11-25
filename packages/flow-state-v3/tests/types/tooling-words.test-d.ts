/* oxlint-disable flow-state/paired-refusals -- limit pins: each exact positive is its own line, which the build makes compile */
import type { Exit } from "effect";
import { describe, expectTypeOf, it } from "vite-plus/test";
import { Pager, PagerMachine } from "../../fixtures/search/machines/pager.ts";
import {
  type Cell,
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

    // @ts-expect-error T97 builds samplesOf over a machine Story (Stories R3); delete this line when it types
    expectTypeOf<MachineStory<never, typeof Pager>>().toExtend<Given>();
    // @ts-expect-error Types R15: a run is not a Story
    expectTypeOf<StoryRun>().toExtend<Given>();
  });
});

declare const samples: Samples;

describe("the pair sweep reports its sequences (Records R13)", () => {
  // Today's exact pin, tests/types/public.test-d.ts (`Array<Cell>`), flips with this build.
  it("pairSweep takes a least depth and returns the cells beside the sequences' report, with no annotation", () => {
    const result = pairSweep(samples, {
      properties: [],
      seeds: [],
      stopAt: [],
      // @ts-expect-error T146 builds pairSweep's depth (Records R13); delete this line when it types
      depth: 5,
    });

    // @ts-expect-error T146 builds pairSweep's { cells, sequences } (Records R13); delete this line when it types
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
    // @ts-expect-error T97 builds the run's disposals (Stories R5); delete this line when it types
    expectTypeOf(run.disposals).toEqualTypeOf<ReadonlyArray<Exit.Exit<void, FlowError>>>();
    // @ts-expect-error Types R15: a checkpoint's cut carries no disposal
    void run.end.disposals;
  });
});
