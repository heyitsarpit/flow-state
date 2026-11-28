import { describe, expect, it } from "vite-plus/test";
import { mainCart } from "../../../fixtures/shop/app.ts";
import { bootingTabAdds } from "../../../fixtures/shop/pending/boot-queue.ts";

// A Story's actor words on a tab whose open is still booting are that page's pre-attach words:
// they wait in the tab's boot queue and drain, in order, once its load answers (Host R18, I30;
// the shop's slow read, step 13).

describe("a booting tab's words wait for its boot (Host R18, I30)", () => {
  it("Host R18, I30: two adds made in a tab whose load waits behind a held write reach its cart once it boots, in the order made", async () => {
    const run = await bootingTabAdds.run();
    const lines = Object.keys(run.checkpoints.booted.read(mainCart)?.memory.lines ?? {});

    expect(lines.filter((l) => l !== "l1")).toEqual(["l2", "l3"]);
  });

  it("Host R18: before the load answers, the booting tab's cart has no line of its own yet", async () => {
    const run = await bootingTabAdds.run();

    expect(run.checkpoints.queued.read(mainCart)).toBeUndefined();
  });
});
