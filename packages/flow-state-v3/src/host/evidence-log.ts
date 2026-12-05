import { Result } from "effect";
import { Evidence } from "../core/evidence.ts";

/**
 * One accepted evidence record with its Runtime-wide sequence.
 */
export type Accepted = { readonly sequence: number; readonly evidence: Evidence };

/**
 * A Runtime's evidence acceptance (S1): the last sequence, whether the boot is over, the records
 * kept until then, and whether the boot found a second tab, which saves nothing.
 */
export type EvidenceLog = {
  readonly sequence: () => number;
  // The last sequence whose state is published: a sink is given no record past it.
  readonly published: () => number;
  readonly onPublished: (listener: () => void) => () => void;
  readonly booted: () => boolean;
  readonly bootstrap: () => ReadonlyArray<Accepted>;
  readonly secondTab: () => boolean;
};

/**
 * A Runtime's evidence log: each record takes the next sequence and is heard by every hook; until
 * the boot is over (`booted`, as the Runtime's life says) it is kept for a sink attached before it. A hook that throws detaches only
 * itself; hooks never change a step.
 */
export const makeEvidenceLog = (booted: () => boolean) => {
  const hooks = new Set<(evidence: Evidence, sequence: number) => void>();
  const publications = new Set<() => void>();
  const bootstrap: Array<Accepted> = [];
  let sequence = 0;
  let published = 0;
  let secondTab = false;

  // Until the boot is over each record is kept; a second tab's boot report is noted.
  const keep = (e: Evidence) => {
    if (!booted()) bootstrap.push({ sequence, evidence: e });
    else if (bootstrap.length > 0) bootstrap.splice(0);

    if (Evidence.$is("Reported")(e) && e.code === "SecondTabNoPersistence") secondTab = true;
  };

  // A hook that throws detaches only itself.
  const tell = (hook: (evidence: Evidence, sequence: number) => void, e: Evidence) => {
    if (Result.isFailure(Result.try({ try: () => hook(e, sequence), catch: () => hook })))
      hooks.delete(hook);
  };

  return {
    accept: (batch: ReadonlyArray<Evidence>) => {
      for (const e of batch) {
        sequence += 1;
        keep(e);

        for (const hook of hooks) tell(hook, e);
      }
    },
    // A publication: every record accepted so far describes published state.
    publish: () => {
      published = sequence;

      for (const listener of publications) listener();
    },
    attach: (hook: (evidence: Evidence, sequence: number) => void) => {
      hooks.add(hook);

      return () => void hooks.delete(hook);
    },
    view: {
      sequence: () => sequence,
      published: () => published,
      onPublished: (listener: () => void) => {
        publications.add(listener);

        return () => void publications.delete(listener);
      },
      booted,
      bootstrap: () => (booted() ? [] : bootstrap),
      secondTab: () => secondTab,
    } satisfies EvidenceLog,
  };
};
