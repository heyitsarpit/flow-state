import { Duration, Effect, Formatter, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { dehydrate } from "../../src/host/server.ts";
import { acme, workspaceSetup } from "../../fixtures/session/app.ts";
import { Org } from "../../fixtures/session/machines/org.ts";
import { orgServerSetup } from "../../fixtures/session/servers.ts";
import { MEMBER, PIN, wallet, walletShopSetup } from "../../fixtures/shop/wallet.ts";

// `dehydrate` from flow-state/server over the session's org header and the shop's wallet
// (Hydration R1, R3, R4; ServerRendering O1, O3).

const within = { within: "2 seconds" } as const;

const text = (payload: unknown) => Formatter.formatJson(payload);

const Omitted = Schema.fromJsonString(Schema.Struct({ omitted: Schema.Array(Schema.Unknown) }));

// A preparation that counts its calls.
const counted = () => {
  const calls = { count: 0 };

  return {
    calls,
    prepare: () => {
      calls.count += 1;
    },
  };
};

// The org header renamed on the server.
const capture = () =>
  dehydrate(
    orgServerSetup,
    (runtime) => {
      runtime.ensureActor(acme).send(Org.E.Rename({ name: "Acme" }));
    },
    within,
  );

describe("one private Runtime per capture (Hydration R1; ServerRendering O1)", () => {
  it("Hydration R1, R3: the org header resolves a JSON-safe payload holding the renamed org", async () => {
    const payload = await capture();

    expect(text(payload)).toContain("Acme");
  });

  it("Hydration R3: two equal captures give equal bytes but for their request token and capture time", async () => {
    const first = await capture();
    const second = await capture();

    const unstamped = (payload: unknown) =>
      text(payload).replaceAll(/"(token|capturedAt)":("[^"]*"|\d+)/g, "");

    expect(unstamped(first)).toBe(unstamped(second));
  });

  it("Hydration R1: a setup with persistence rejects DehydratePersistentSetup before prepare runs", async () => {
    const { calls, prepare } = counted();

    // @ts-expect-error Hydration R1: a setup with persistence is a type error
    await expect(dehydrate(workspaceSetup, prepare, within)).rejects.toThrow(
      /DehydratePersistentSetup/,
    );
    expect(calls.count).toBe(0);
  });

  it("Hydration R1: a within of 0, -1 ms or infinity rejects before prepare runs", async () => {
    const { calls, prepare } = counted();

    for (const bad of [Duration.zero, Duration.millis(-1), Duration.infinity])
      await expect(dehydrate(orgServerSetup, prepare, { within: bad })).rejects.toThrow();

    expect(calls.count).toBe(0);
  });

  it("Hydration R1: a prepare that throws rejects with what it threw", async () => {
    const thrown = new Error("prepare failed");

    await expect(
      dehydrate(
        orgServerSetup,
        () => {
          throw thrown;
        },
        within,
      ),
    ).rejects.toThrow(/prepare failed/);
  });

  it("Hydration R1: a prepare whose promise later rejects rejects the call, and that rejection is caught, never left unhandled", async () => {
    const unhandled: Array<unknown> = [];
    const hear = (reason: unknown) => void unhandled.push(reason);

    process.on("unhandledRejection", hear);

    await expect(
      // oxlint-disable-next-line typescript/no-misused-promises -- the wrong ending under test: a prepare that returns a rejecting promise
      dehydrate(orgServerSetup, () => Promise.reject(new Error("late")), within),
    ).rejects.toThrow(/prepare/);
    await Effect.runPromise(Effect.sleep(Duration.millis(5)));
    process.off("unhandledRejection", hear);

    expect(unhandled).toEqual([]);
  });

  it("Hydration R1: a prepare that returns a promise rejects", async () => {
    // oxlint-disable-next-line typescript/no-misused-promises -- the wrong ending under test: a prepare that returns a promise
    await expect(dehydrate(orgServerSetup, () => Promise.resolve(), within)).rejects.toThrow();
  });
});

describe("sensitive values never enter a payload (Hydration R4; ServerRendering O3)", () => {
  it("Hydration R4, I2: the wallet named by a sensitive member number is omitted whole: no member, PIN or digest", async () => {
    const payload = await dehydrate(
      walletShopSetup,
      (runtime) => {
        runtime.ensureActor(wallet);
      },
      within,
    );

    expect(text(payload)).not.toContain(String(MEMBER));
    expect(text(payload)).not.toContain(String(PIN));
    expect(text(payload)).not.toContain("hmac:");
  });

  it("Hydration R4: the omitted wallet is listed once, with no value", async () => {
    const payload = await dehydrate(
      walletShopSetup,
      (runtime) => {
        runtime.ensureActor(wallet);
      },
      within,
    );

    expect(Schema.decodeUnknownSync(Omitted)(text(payload)).omitted).toHaveLength(1);
  });
});
