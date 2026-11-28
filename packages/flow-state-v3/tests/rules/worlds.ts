import { Data } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { LIMITS } from "../limits.ts";
import { Step, type Scripted } from "../../src/host/testing/index.ts";
import { RuntimeDefaults } from "../../src/index.ts";
import { Evidence } from "../../src/host/internals.ts";
import { brokenOf } from "./rules.ts";
import { openFor } from "./sweep.ts";

type Ensure = Extract<Step, { readonly _tag: "ensure" }>;

const StepEnum = Data.taggedEnum<Step>();

// A rule over every app's Stories has refs of none, so it writes an ensure step as data.
// RETURN_TYPE: an ensure step, as a Story holds it.
const ensureOf = (actor: Ensure["actor"], context: Ensure["context"]): Step =>
  StepEnum.ensure({ actor, context });

/**
 * Declares the tests that run each of the given Stories under another world: another seed, and
 * an ending reload after which every actor that wrote attaches.
 */
export const underAnotherWorld = (which: string, stories: ReadonlyArray<Scripted<string>>) =>
  describe(`${which} under another world`, () => {
    for (const story of stories)
      it(
        `${story.id}: under another seed, so other session ids and a shuffled load order, it keeps every rule (WriteLanes I6)`,
        async () => {
          const first = await story.run();
          const other = await story.run({ steps: story.steps, seed: 2 });
          expect(brokenOf(other)).toEqual([]);

          const mints = (run: typeof first) =>
            run.evidence.flatMap((e) => (Evidence.$is("Minted")(e) ? [e.attempt] : []));

          expect(mints(other).filter((id) => mints(first).includes(id))).toEqual([]);
        },
        LIMITS.otherWorld,
      );

    for (const story of stories)
      it(
        `${story.id}: ended by a reload, then every actor that wrote attached, it keeps every rule (Restore I1)`,
        async () => {
          const first = await story.run();

          const writers = new Map(
            first.evidence.flatMap((e) =>
              Evidence.$is("Minted")(e)
                ? [[`${e.actor.machine}/${e.actor.name}`, e.actor] as const]
                : [],
            ),
          );

          const reload = Step.reload({ reattach: true, inflight: "abort" });

          const steps = [
            ...story.steps.slice(0, openFor(story, reload)),
            reload,
            // The cut right after the reload lets Restore I1 judge it.
            Step.checkpoint({ name: "~reloaded" }),
            // Each writer is ensured with the context its Story's ref gave it, as an app does.
            ...[...writers].map(([key, actor]) =>
              ensureOf(
                actor,
                story.steps.flatMap((s) =>
                  StepEnum.$is("ensure")(s) && `${s.actor.machine}/${s.actor.name}` === key
                    ? [s.context]
                    : [],
                )[0] ?? new Map(),
              ),
            ),
            Step.advance({ duration: RuntimeDefaults.disposalBound }),
          ];

          const run = await story.run({ steps });
          expect(brokenOf(run)).toEqual([]);

          expect(Object.keys(run.checkpoints)).toContain("~reloaded");
        },
        LIMITS.otherWorld,
      );
  });
