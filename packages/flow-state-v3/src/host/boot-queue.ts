import { Data, MutableRef, Result } from "effect";

/**
 * Whose words a queued word is: a React handle, or a Story's actor on its tab. An attach the drain
 * refuses drops every later word of its owner.
 */
export type WordOwner = WeakKey | string;

/**
 * One word made before ready: an attach, which the drain may refuse, or a send.
 */
export type BootWord = Data.TaggedEnum<{
  Attach: {
    owner: WordOwner;
    run: () => void;
    // FLOW_STATE_ALLOW_UNKNOWN: whatever the attach threw, raised to its owner as an attach after ready is.
    refused: (thrown: unknown) => void;
  };
  Send: { owner: WordOwner; run: () => void };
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
     * A shared handle's unmount before the drain: its attach leaves, its sends stay.
     */
    withdrawAttach: (owner: WordOwner) =>
      keepOnly((w) => w.owner !== owner || BootWord.$is("Send")(w)),
    /**
     * A local handle's unmount before the drain: every word of it leaves, since its actor never
     * existed.
     */
    withdrawAll: (owner: WordOwner) => keepOnly((w) => w.owner !== owner),
    /**
     * Offers every queued word in order, words made meanwhile included; an attach refused raises
     * to its owner and drops that owner's later words. A drop meanwhile stops it. Then drained.
     */
    drain: () =>
      gathered((words) => {
        const refused = new Set<WordOwner>();

        for (
          let word = words.shift();
          word !== undefined && Phase.$is("Gathering")(MutableRef.get(phase));
          word = words.shift()
        ) {
          if (refused.has(word.owner)) continue;

          BootWord.$match(word, {
            Attach: ({ owner, run, refused: raise }) => {
              const ran = Result.try({ try: run, catch: (thrown) => thrown });

              if (Result.isFailure(ran)) {
                refused.add(owner);
                raise(ran.failure);
              }
            },
            Send: ({ run }) => run(),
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
