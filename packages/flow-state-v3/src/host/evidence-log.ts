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
 * the boot is over it is kept for a sink attached before it. A hook that throws detaches only
 * itself; hooks never change a step.
 */
export const makeEvidenceLog = () => {
  const hooks = new Set<(evidence: Evidence, sequence: number) => void>();
  const publications = new Set<() => void>();
  const bootstrap: Array<Accepted> = [];
  let sequence = 0;
  let published = 0;
  let booted = false;
  let secondTab = false;

  return {
    accept: (batch: ReadonlyArray<Evidence>) => {
      for (const e of batch) {
        sequence += 1;

        if (!booted) bootstrap.push({ sequence, evidence: e });

        if (Evidence.$is("Reported")(e) && e.code === "SecondTabNoPersistence") secondTab = true;

        for (const hook of hooks)
          if (Result.isFailure(Result.try({ try: () => hook(e, sequence), catch: () => hook })))
            hooks.delete(hook);
      }
    },
    // A publication: every record accepted so far describes published state.
    publish: () => {
      published = sequence;

      for (const listener of publications) listener();
    },
    // The boot is over: a sink attached from now on is late.
    boot: () => {
      booted = true;
      bootstrap.splice(0);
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
      booted: () => booted,
      bootstrap: () => bootstrap,
      secondTab: () => secondTab,
    } satisfies EvidenceLog,
  };
};
