import { Option, Predicate } from "effect";

/**
 * How a run ended, as text a test compares: "resolved", or the rejection's tag with its reason
 * and the world's time when it names them.
 */
// FLOW_STATE_ALLOW_UNKNOWN: a run, a property test or a construction, each of its own result type.
export const endingOf = <A>(run: Promise<A>) =>
  run.then(
    () => "resolved",
    // FLOW_STATE_ALLOW_UNKNOWN: a rejection carries whatever was thrown; its tag is read below.
    (e: unknown) => {
      const tag = Predicate.hasProperty(e, "_tag") ? String(e._tag) : "untagged";
      const reason = Predicate.hasProperty(e, "reason") ? ` ${String(e.reason)}` : "";

      const now =
        Predicate.hasProperty(e, "now") && Option.isOption(e.now) && Option.isSome(e.now)
          ? ` at ${String(e.now.value)}`
          : "";

      return `${tag}${reason}${now}`;
    },
  );
