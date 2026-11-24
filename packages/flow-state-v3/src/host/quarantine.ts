import { Cause, Data, Option } from "effect";

/**
 * A ref whose ended actors' cleanups failed: failures no ensure has reported, failures one has, or
 * both, when a failure lands after an ensure reported the earlier ones.
 */
export type Quarantine = Data.TaggedEnum<{
  // FLOW_STATE_ALLOW_UNKNOWN: a cleanup fails with whatever it threw.
  Unheard: { unheard: Cause.Cause<unknown> };
  // FLOW_STATE_ALLOW_UNKNOWN: a cleanup fails with whatever it threw.
  Heard: { heard: Cause.Cause<unknown> };
  // FLOW_STATE_ALLOW_UNKNOWN: a cleanup fails with whatever it threw.
  Partly: { heard: Cause.Cause<unknown>; unheard: Cause.Cause<unknown> };
}>;

/**
 * Constructors and matchers for {@link Quarantine}.
 */
export const Quarantine = Data.taggedEnum<Quarantine>();

/**
 * The quarantine once a cleanup failure lands: it joins the failures no ensure has reported.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a cleanup fails with whatever it threw.
export const failedIn = (held: Option.Option<Quarantine>, cause: Cause.Cause<unknown>) =>
  Option.match(held, {
    onNone: () => Quarantine.Unheard({ unheard: cause }),
    onSome: Quarantine.$match({
      Unheard: ({ unheard }) => Quarantine.Unheard({ unheard: Cause.combine(unheard, cause) }),
      Heard: ({ heard }) => Quarantine.Partly({ heard, unheard: cause }),
      Partly: ({ heard, unheard }) =>
        Quarantine.Partly({ heard, unheard: Cause.combine(unheard, cause) }),
    }),
  });

/**
 * Every failure a quarantine holds, in the order they landed: what an ensure reports.
 */
export const wholeOf = Quarantine.$match({
  Unheard: ({ unheard }) => unheard,
  Heard: ({ heard }) => heard,
  Partly: ({ heard, unheard }) => Cause.combine(heard, unheard),
});

/**
 * The failures no ensure has reported, if any: what a lift or the Runtime's close reports.
 */
export const unheardOf = Quarantine.$match({
  Unheard: ({ unheard }) => Option.some(unheard),
  Heard: () => Option.none(),
  Partly: ({ unheard }) => Option.some(unheard),
});
