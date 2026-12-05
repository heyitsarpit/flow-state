import { describe, expect, it } from "vite-plus/test";
import { acme, badge, mainInbox } from "../../fixtures/session/app.ts";
import { headerPresented } from "../../fixtures/session/stories/presented.ts";
import { mailSearch, rowMenu } from "../../fixtures/session/mail-app.ts";
import { MailSearch } from "../../fixtures/session/machines/mail-search.ts";
import { RowMenu } from "../../fixtures/session/machines/row-menu.ts";
import {
  mailArchive,
  mailArchiveClosed,
  mailEmptySearch,
  mailEscapeCloses,
} from "../../fixtures/session/stories/mail.ts";
import { evidenceOf } from "../../src/host/testing/index.ts";
import { Evidence } from "../../src/host/internals.ts";
import { played } from "../rules/played.ts";

// The mail screen's Stories, which the presentation reds play: each checkpoint holds what the screen
// shows there.

describe("session mail screen", () => {
  it("archiving Ada's message from her row menu closes the menu and leaves Bob's (wrong ending: Bob's archived, or the menu still open)", async () => {
    const run = await played(mailArchive);

    expect(run.checkpoints.inbox.read(mainInbox)?.memory.messages.map((m) => m.id)).toEqual([
      "m-7",
      "m-8",
    ]);
    expect(run.checkpoints.results.read(mailSearch)?.memory.submitted).toBe("invoice");
    expect(run.checkpoints.menuOpen.read(rowMenu)?.state).toBe("OPEN");
    expect(run.checkpoints.archived.read(rowMenu)?.state).toBe("CLOSED");
    expect(run.checkpoints.archived.read(rowMenu)?.memory.archived).toEqual(["m-7"]);
  });

  it("a blank search is denied EmptyQuery and keeps the last submitted query (wrong ending: an empty query submitted)", async () => {
    const run = await played(mailEmptySearch);
    const denied = evidenceOf(run, MailSearch.E.Submitted).filter(Evidence.$is("Denied"));

    expect(denied).toHaveLength(1);
    expect(denied.flatMap((e) => ("reasons" in e ? e.reasons : []))).toEqual(["EmptyQuery"]);
    expect(run.checkpoints.refused.read(mailSearch)?.memory.submitted).toBe("");
  });

  it("Escape closes Bob's menu with its reason (wrong ending: the menu still open)", async () => {
    const run = await played(mailEscapeCloses);

    expect(run.checkpoints.open.read(rowMenu)?.memory.openFor).toBe("m-8");
    expect(run.checkpoints.closed.read(rowMenu)?.state).toBe("CLOSED");
  });

  it("archiving with every menu closed archives nothing (wrong ending: a message archived)", async () => {
    const run = await played(mailArchiveClosed);

    expect(evidenceOf(run, RowMenu.E.Archive).filter(Evidence.$is("Delivered"))).toHaveLength(0);
    expect(run.checkpoints.unheard.read(rowMenu)?.memory.archived).toEqual([]);
  });
});

describe("session header presented", () => {
  it("naming the organisation then pinging the badge reaches each checkpoint (wrong ending: the badge unpinged)", async () => {
    const run = await played(headerPresented);

    expect(run.checkpoints.named.read(acme)?.memory.name).toBe("Acme");
    expect(run.checkpoints.pinged.read(badge)?.memory.pings).toBe(1);
  });
});
