import { Effect, Layer, Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Store, StoreScope } from "../../../src/host/persistence.ts";
import { Fake, storeContract } from "../../../src/host/testing/index.ts";
import { epochCases } from "./epoch-cases.ts";

epochCases("Fake.storage", () => Fake.storage.layer());

describe("storeContract fails a store with no fence (Persistence O7)", () => {
  it("a store whose writes ignore a later claim fails the fence case", async () => {
    const cases: Array<{ readonly name: string; readonly body: () => Promise<void> }> = [];

    // A store over one Map per scope with `clear` but no epoch: every build writes.
    const scopes = new Map<string, Map<string, string>>();

    const unfenced = Layer.effect(
      Store,
      Effect.map(Effect.service(StoreScope), ({ app, scope }) => {
        const records = scopes.get(`${app} ${scope}`) ?? new Map<string, string>();
        scopes.set(`${app} ${scope}`, records);

        return Store.of({
          load: Effect.sync(() => new Map(records)),
          write: (batch) =>
            Effect.sync(() => {
              for (const w of batch)
                Option.match(w.value, {
                  onNone: () => records.delete(w.key),
                  onSome: (text) => records.set(w.key, text),
                });
            }),
          clear: Effect.sync(() => records.clear()),
        });
      }),
    );

    storeContract("unfenced", unfenced, {
      describe: (_, body) => body(),
      it: (name, body) => cases.push({ name, body }),
    });

    const failed = (
      await Promise.all(
        cases.map((c) =>
          c.body().then(
            () => [],
            () => [c.name],
          ),
        ),
      )
    ).flat();

    expect(failed).toContain(
      "a later build's load fences the earlier build: its write is refused fenced and lands nothing",
    );
  });
});
