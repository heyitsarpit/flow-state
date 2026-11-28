import { Data, MutableRef, Result } from "effect";

/**
 * Whose words a queued word is: a React handle, or a Story's actor on its tab. An attach the drain
 * refuses drops every later word of its owner.
 */
export type WordOwner = WeakKey | string;

/**
 * One word made before ready: an attach, which the drain may refuse, or any later word of its owner
 * (a send, props, a release, a disposal), run in its turn.
 */
export type BootWord = Data.TaggedEnum<{
  Attach: {
    owner: WordOwner;
    run: () => void;
    // FLOW_STATE_ALLOW_UNKNOWN: whatever the attach threw, raised to its owner as an attach after ready is.
    refused: (thrown: unknown) => void;
  };
  Word: { owner: WordOwner; run: () => void };
}>;

/**
 * Builds a {@link BootWord}.
 */
export const BootWord = Data.taggedEnum<BootWord>();

type Phase = Data.TaggedEnum<{
  Gathering: { words: Array<BootWord> };
  Drained: {};
  Dropped: {};
}>;

const Phase = Data.taggedEnum<Phase>();

/**
 * A Runtime's one boot queue: every word made before ready, by every handle and a booting tab's
 * Story, in the order made. Ready's success drains it once, in one synchronous pass; a failed
 * ready, a disposal before ready, or the page's death drops it whole.
 */
export const makeBootQueue = () => {
  const phase = MutableRef.make<Phase>(Phase.Gathering({ words: [] }));

  const gathered = (use: (words: Array<BootWord>) => void) =>
    Phase.$match(MutableRef.get(phase), {
      Gathering: ({ words }) => use(words),
      Drained: () => undefined,
      Dropped: () => undefined,
    });

  const keepOnly = (keep: (word: BootWord) => boolean) =>
    gathered((words) => void words.splice(0, words.length, ...words.filter(keep)));

  return {
    /**
     * Whether words made now wait for the drain.
     */
    gathering: () => Phase.$is("Gathering")(MutableRef.get(phase)),
    /**
     * Queues `word` while the queue gathers, an attach ahead of its owner's queued sends, so they
     * never precede it; once drained or dropped, `otherwise` runs it as any word of that life.
     */
    offer: (word: BootWord, otherwise: () => void) =>
      Phase.$match(MutableRef.get(phase), {
        Gathering: ({ words }) => {
          const first = BootWord.$is("Attach")(word)
            ? words.findIndex((w) => w.owner === word.owner)
            : -1;

          if (first < 0) words.push(word);
          else words.splice(first, 0, word);
        },
        Drained: otherwise,
        Dropped: otherwise,
      }),
    /**
     * A shared handle's unmount before the drain: its attach leaves, its other words stay.
     */
    withdrawAttach: (owner: WordOwner) =>
      keepOnly((w) => w.owner !== owner || BootWord.$is("Word")(w)),
    /**
     * A release before the drain: the owner's last queued attach leaves, as an unmount's does;
     * false when none is queued, so the release is a word of its own.
     */
    withdrawLastAttach: (owner: WordOwner) => {
      let withdrawn = false;

      gathered((words) => {
        const at = words.findLastIndex((w) => w.owner === owner && BootWord.$is("Attach")(w));

        if (at < 0) return;

        words.splice(at, 1);
        withdrawn = true;
      });

      return withdrawn;
    },
    /**
     * A local handle's unmount before the drain: every word of it leaves, since its actor never
     * existed.
     */
    withdrawAll: (owner: WordOwner) => keepOnly((w) => w.owner !== owner),
    /**
     * Offers every queued word in order, words made meanwhile included. An attach refused raises
     * to its owner and drops that owner's later words; any other word that throws is confined to
     * itself and goes to `reported`. A drop meanwhile stops it. Then drained.
     */
    // FLOW_STATE_ALLOW_UNKNOWN: whatever a queued word threw, reported as the Runtime reports a fault.
    drain: (reported: (thrown: unknown) => void) =>
      gathered((words) => {
        const refused = new Set<WordOwner>();

        for (
          let word = words.shift();
          word !== undefined && Phase.$is("Gathering")(MutableRef.get(phase));
          word = words.shift()
        ) {
          if (refused.has(word.owner)) continue;

          const ran = Result.try({ try: word.run, catch: (thrown) => thrown });

          if (Result.isSuccess(ran)) continue;

          BootWord.$match(word, {
            Attach: ({ owner, refused: raise }) => {
              refused.add(owner);
              raise(ran.failure);
            },
            Word: () => reported(ran.failure),
          });
        }

        if (Phase.$is("Gathering")(MutableRef.get(phase))) MutableRef.set(phase, Phase.Drained());
      }),
    /**
     * Drops a queue still gathering: nothing in it runs. A drained queue stays drained.
     */
    drop: () => gathered(() => MutableRef.set(phase, Phase.Dropped())),
  };
};

/**
 * A Runtime's boot queue.
 */
export type BootQueue = ReturnType<typeof makeBootQueue>;
