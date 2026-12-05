import { describe, expect, it } from "vite-plus/test";
import { mainBadge, mainCart, mainShopper } from "../../fixtures/shop/app.ts";
import {
  bootingTabAdds,
  bootingTabDetached,
  bootingTabReloaded,
} from "../../fixtures/shop/stories/boot-queue.ts";
import { Carts } from "../../fixtures/shop/server/carts.ts";

// A Story's actor words on a tab whose open is still booting are that page's pre-attach words:
// they wait in the tab's boot queue, drain in order after the Boot step restored the saved
// records, and die with the page (Host R18, I30, I31; the shop's slow read).

describe("a booting tab's words wait for its boot and die with its page (Host R18, I30, I31)", () => {
  it("Host R18, I30: the booting tab's cart restores the saved line first, then takes the add and the saved line's new quantity in the order made", async () => {
    const run = await bootingTabAdds.run();
    const booted = run.checkpoints.booted;
    const lines = booted.read(mainCart)?.memory.lines ?? {};

    // A drain before the Boot step loses the restored line, or refuses the new quantity NoLine.
    expect(Object.keys(lines)).toEqual(["l1", "l2"]);
    expect(lines["l1"]?.quantity).toBe(3);
    expect(booted.read(mainShopper)?.memory.name).toBe("Ada");
  });

  it("Host R18: before the load answers, the booting tab has no cart of its own yet", async () => {
    const run = await bootingTabAdds.run();

    expect(run.checkpoints.queued.read(mainCart)).toBeUndefined();
  });

  it("Host R18, I31 (Story of the wrong ending): a reload while the words wait drops them with the page; the next boot has the saved line alone, and the cart service took each add once at most", async () => {
    const run = await bootingTabReloaded.run();
    const booted = run.checkpoints.booted;

    // Wrong ending: a queue kept on the Story's tab replays its words after the reload.
    expect(Object.keys(booted.read(mainCart)?.memory.lines ?? {})).toEqual(["l1"]);
    expect(booted.read(mainCart)?.memory.wanted).toEqual({});
    expect(booted.read(Carts.addLine).map((c) => c.input.lineId)).toEqual(["l1"]);
  });

  it("Host R18 (Story of the wrong ending): a detach on the booting tab takes back its queued ensure, so once it boots and the free grace passes no badge lives there holding a released use", async () => {
    const run = await bootingTabDetached.run();

    // Wrong ending: the release dropped while booting, then the queued ensure run at the drain.
    expect(run.checkpoints.booted.read(mainBadge)).toBeUndefined();
  });
});
