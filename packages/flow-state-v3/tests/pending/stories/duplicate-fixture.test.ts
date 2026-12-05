import { describe, expect, it } from "vite-plus/test";
import { bankSetup } from "../../../fixtures/transfers/app.ts";
import { BankFake } from "../../../fixtures/transfers/server/layer.ts";
import { PromiseBank } from "../../../fixtures/transfers/stories/promise-bank.ts";
import { runRules } from "../../../fixtures/rules.ts";
import { Story } from "../../../src/host/testing/index.ts";
import { loose } from "../../../src/test/loose.ts";
import { endingOf } from "../../stories/rejection.ts";

// DuplicateFixture over two different Layers of one service (Stories R25; Testing O3), held
// pending: an Effect Layer names no service until it is built, so the run cannot see the clash
// before either provider is acquired; holding it needs fixtures that declare their Tags.

describe("DuplicateFixture over two Layers of one service (Stories R25)", () => {
  it("Stories R25: two different fixtures of one service, past the type check, are DuplicateFixture before either builds (wrong ending: the later one wins)", async () => {
    const twice = Story.app(bankSetup, {
      id: "errors/duplicate-service",
      fixtures: loose([BankFake, PromiseBank]),
      runRules,
    });

    expect(await endingOf(twice.run())).toBe("DuplicateFixture");
  });
});
