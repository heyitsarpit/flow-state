import { Effect, Layer, Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import {
  layerMemory,
  Store,
  StorageFailure,
  StoreScope,
  type StoreWrite,
} from "../../src/host/persistence.ts";
import { Fake, storeContract } from "../../src/host/testing/index.ts";

storeContract("Fake.storage", Fake.storage.layer(), { describe, it });

storeContract("layerMemory", layerMemory(), { describe, it });

// What a store does to each batch it is given: a sound store keeps it as it is.
type Flaw = (batch: ReadonlyArray<StoreWrite>) => ReadonlyArray<StoreWrite>;

// A store a user writes over plain Maps, as a custom adapter would be: one Map per app and scope,
// kept outside the Layer so a later build loads what an earlier one wrote, with the number of the
// last claim; each build remembers its own claim and closes with its Scope.
const mapStore = (flaw: Flaw = (batch) => batch) => {
  const scopes = new Map<string, { readonly records: Map<string, string>; claim: number }>();

  return Layer.effect(
    Store,
    Effect.gen(function* () {
      const { app, scope } = yield* StoreScope;

      const kept = scopes.get(`${app} ${scope}`) ?? {
        records: new Map<string, string>(),
        claim: 0,
      };

      scopes.set(`${app} ${scope}`, kept);
      const own = { claim: 0, open: true };
      yield* Effect.addFinalizer(() => Effect.sync(() => void (own.open = false)));

      const refused = () => {
        if (!own.open) return Option.some(new StorageFailure({ reason: "closed" }));

        return own.claim === 0 || own.claim !== kept.claim
          ? Option.some(new StorageFailure({ reason: "fenced" }))
          : Option.none();
      };

      const guarded = (act: () => void) =>
        Effect.suspend(() =>
          Option.match(refused(), { onSome: Effect.fail, onNone: () => Effect.sync(act) }),
        );

      return Store.of({
        load: Effect.suspend(() => {
          if (!own.open) return Effect.fail(new StorageFailure({ reason: "closed" }));
          kept.claim += 1;
          own.claim = kept.claim;

          return Effect.succeed(new Map(kept.records));
        }),
        write: (batch) =>
          guarded(() => {
            for (const w of flaw(batch))
              Option.match(w.value, {
                onNone: () => kept.records.delete(w.key),
                onSome: (text) => kept.records.set(w.key, text),
              });
          }),
        clear: guarded(() => {
          kept.records.clear();
          kept.claim += 1;
        }),
      });
    }),
  );
};

storeContract("a plain Map store", mapStore(), { describe, it });

// A flaw that changes each text a store writes.
// RETURN_TYPE: a Flaw, so the batch it returns keeps the StoreWrite type its literals would narrow.
const textFlaw =
  (change: (text: string) => Option.Option<string>): Flaw =>
  (batch) =>
    batch.flatMap((w) =>
      Option.match(w.value, {
        onNone: () => [w],
        onSome: (text) =>
          Option.match(change(text), {
            onNone: () => [],
            onSome: (kept) => [{ key: w.key, value: Option.some(kept) }],
          }),
      }),
    );

// The names of the contract's cases a store fails, each case run as a runner would run it.
const failedBy = async (layer: Layer.Layer<Store, never, StoreScope>) => {
  const cases: Array<{ readonly name: string; readonly body: () => Promise<void> }> = [];

  storeContract("flawed", layer, {
    describe: (_, body) => body(),
    it: (name, body) => cases.push({ name, body }),
  });

  const failed = await Promise.all(
    cases.map((c) =>
      c.body().then(
        () => [],
        () => [c.name],
      ),
    ),
  );

  return failed.flat();
};

const keptExactly = "text and keys are kept exactly";

describe("storeContract fails a store that breaks it (Pending D9)", () => {
  it("a sound store fails no case", async () => {
    expect(await failedBy(mapStore())).toEqual([]);
  });

  const mangled: ReadonlyArray<readonly [string, (text: string) => Option.Option<string>]> = [
    ["writes a line separator as a space", (text) => Option.some(text.replaceAll("\u2028", " "))],
    [
      "writes a character outside the BMP as ?",
      (text) => Option.some(text.replaceAll(/\p{Cs}|[\u{10000}-\u{10FFFF}]/gu, "?")),
    ],
    ["drops an empty text", (text) => (text === "" ? Option.none() : Option.some(text))],
    ["cuts a text at 65,535 characters", (text) => Option.some(text.slice(0, 65_535))],
  ];

  for (const [flaw, change] of mangled)
    it(`a store that ${flaw} fails "${keptExactly}"`, async () => {
      expect(await failedBy(mapStore(textFlaw(change)))).toEqual([keptExactly]);
    });

  it("a store that drops the last record of each batch fails what landed", async () => {
    expect(await failedBy(mapStore((batch) => batch.slice(0, -1)))).toContain(
      "a load gives exactly what landed, removals included",
    );
  });
});
