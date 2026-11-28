import { Data, MutableRef, Result } from "effect";

/**
 * Whose words a queued word is: a React handle, or a Story's actor on its tab. An attach the drain
 * refuses drops every later word of its handle.
 */
export type WordOwner = WeakKey | string;

/**
 * One word made before ready (Host S17): an attach, which the drain may refuse, or a send.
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
 * A Runtime's one boot queue (Host R18, S17): every word made before ready, by every handle and a
 * booting tab's Story, in the order made. Ready's success drains it once, in one synchronous pass;
 * a failed ready, a disposal before ready, or the page's death drops it whole.
 */
export const makeBootQueue = () => {
  const phase = MutableRef.make<Phase>(Phase.Gathering({ words: [] }));

  return {
    /**
     * Whether words made now wait for the drain.
     */
    gathering: () => Phase.$is("Gathering")(MutableRef.get(phase)),
    /**
     * Appends `word` while the queue gathers; once drained or dropped, the word is the caller's to
     * run as any word of that life.
     */
    offer: (
      word: BootWord,
      otherwise: { readonly Drained: () => void; readonly Dropped: () => void },
    ) =>
      Phase.$match(MutableRef.get(phase), {
        Gathering: ({ words }) => void words.push(word),
        Drained: otherwise.Drained,
        Dropped: otherwise.Dropped,
      }),
    /**
     * An owner's unmount before the drain: its attach alone leaves (a shared handle's sends stay),
     * or every word of it (a local handle, whose actor never existed).
     */
    withdraw: (owner: WordOwner, which: "attach" | "all") => {
      const current = MutableRef.get(phase);

      if (!Phase.$is("Gathering")(current)) return;

      const { words } = current;

      const kept = words.filter(
        (w) => w.owner !== owner || (which === "attach" && BootWord.$is("Send")(w)),
      );

      words.splice(0, words.length, ...kept);
    },
    /**
     * Offers every queued word in order, words made meanwhile included; an attach refused raises
     * to its owner and drops that owner's later words. Then drained.
     */
    drain: () => {
      const current = MutableRef.get(phase);

      if (!Phase.$is("Gathering")(current)) return;

      const { words } = current;
      const refused = new Set<WordOwner>();

      for (let n = 0; n < words.length; n++) {
        const word = words[n];

        if (word === undefined || refused.has(word.owner)) continue;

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

      MutableRef.set(phase, Phase.Drained());
    },
    /**
     * Drops a queue still gathering: nothing in it runs. A drained queue stays drained.
     */
    drop: () => {
      if (Phase.$is("Gathering")(MutableRef.get(phase))) MutableRef.set(phase, Phase.Dropped());
    },
  };
};

/**
 * A Runtime's boot queue.
 */
export type BootQueue = ReturnType<typeof makeBootQueue>;
