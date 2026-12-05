import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { mainInbox } from "../app.ts";
import { mailSearch, mailSetup, rowMenu } from "../mail-app.ts";
import { Inbox } from "../machines/inbox.ts";
import { MailSearch } from "../machines/mail-search.ts";
import { RowMenu } from "../machines/row-menu.ts";

/**
 * The mail screen with two messages in the inbox, Ada's (`m-7`) and Bob's (`m-8`): every mail Story
 * starts here.
 */
export const mailStory = (id: string) =>
  Story.app(mailSetup, { id, fixtures: [], runRules })
    .ensure(mainInbox)
    .ensure(mailSearch)
    .ensure(rowMenu)
    .send(mainInbox, Inbox.E.Arrive({ id: "m-7", from: "ada", at: 1, replyTo: "" }))
    .send(mainInbox, Inbox.E.Arrive({ id: "m-8", from: "bob", at: 2, replyTo: "" }))
    .checkpoint("inbox");

/**
 * The reader searches, opens Ada's row menu and archives her message.
 */
export const mailArchive = mailStory("session/mail-archive")
  .send(mailSearch, MailSearch.E.QueryChanged({ query: "invoice" }))
  .send(mailSearch, MailSearch.E.Submitted({ query: "invoice" }))
  .checkpoint("results")
  .send(rowMenu, RowMenu.E.Open({ itemId: "m-7" }))
  .checkpoint("menuOpen")
  .send(rowMenu, RowMenu.E.Archive())
  .checkpoint("archived");

/**
 * A blank search is refused with `EmptyQuery`.
 */
export const mailEmptySearch = mailStory("session/mail-empty")
  .send(mailSearch, MailSearch.E.Submitted({ query: "  " }))
  .checkpoint("refused");

/**
 * Bob's row menu opens, and Escape closes it.
 */
export const mailEscapeCloses = mailStory("session/mail-escape")
  .send(rowMenu, RowMenu.E.Open({ itemId: "m-8" }))
  .checkpoint("open")
  .send(rowMenu, RowMenu.E.Close({ itemId: "m-8", reason: "escape-key" }))
  .checkpoint("closed");

/**
 * Bob's row menu opens, a search runs while it is open, and Escape closes it.
 */
export const mailEscapeAfterSearch = mailStory("session/mail-escape-after-search")
  .send(rowMenu, RowMenu.E.Open({ itemId: "m-8" }))
  .checkpoint("open")
  .send(mailSearch, MailSearch.E.QueryChanged({ query: "invoice" }))
  .checkpoint("searched")
  .send(rowMenu, RowMenu.E.Close({ itemId: "m-8", reason: "escape-key" }))
  .checkpoint("closed");

/**
 * A Story that archives while every row menu is closed: the menu has no Archive there, and no
 * control on the screen could have sent it.
 */
export const mailArchiveClosed = mailStory("session/mail-archive-closed")
  .send(rowMenu, RowMenu.E.Archive())
  .checkpoint("unheard");

/**
 * The mail Stories, by export name.
 */
export const mailStories = {
  mailArchive,
  mailEmptySearch,
  mailEscapeCloses,
  mailEscapeAfterSearch,
  mailArchiveClosed,
};
