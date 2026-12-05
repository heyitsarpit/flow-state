import { Story } from "../../../src/host/testing/index.ts";
import { kanbanFakes } from "../server/fakes.ts";
import { runRules } from "../../rules.ts";
import { board, firstCard, kanbanSetup, workspace } from "../app.ts";
import { CardDetail } from "../machines/card-detail.ts";
import { Workspace } from "../machines/workspace.ts";
import { Boards } from "../server/boards.ts";

/**
 * Ada signed in with the first card's panel open on the roadmap.
 */
export const commenting = (id: string) =>
  Story.app(kanbanSetup, { id, fixtures: kanbanFakes, runRules })
    .ensure(workspace)
    .send(workspace, Workspace.E.SignIn({ member: "ada" }))
    .ensure(board("roadmap"))
    .ensure(firstCard)
    .send(firstCard, CardDetail.E.Comment())
    .send(firstCard, CardDetail.E.Type({ text: "Looks good" }));

/**
 * Save and close: the comment is posted and the box closed in one turn; the comment goes out,
 * and its answer, held until the box is open again, is heard by the new box. Wrong ending: the
 * box's listed cancel withdraws the comment it just posted.
 */
export const commentSaveClose = commenting("kanban/comment-save-close")
  .world(Boards.comment.hold())
  .send(firstCard, CardDetail.E.Save({ close: true }))
  .checkpoint("closed")
  .send(firstCard, CardDetail.E.Comment())
  .world(Boards.comment.release())
  .checkpoint("heard");

/**
 * Save and stay open twice, the first comment held on the wire and the second waiting behind it,
 * then discard: the closed box releases both, and the one still waiting is never sent.
 */
export const commentStale = commenting("kanban/comment-stale")
  .world(Boards.comment.hold())
  .send(firstCard, CardDetail.E.Save({ close: false }))
  .send(firstCard, CardDetail.E.Type({ text: "One more thing" }))
  .send(firstCard, CardDetail.E.Save({ close: false }))
  .checkpoint("posting")
  .send(firstCard, CardDetail.E.Discard())
  .checkpoint("discarded")
  .world(Boards.comment.release())
  .checkpoint("released");

/**
 * One lane, two turns: a comment held on the wire from an earlier save, then a second comment
 * saved and closed in one turn. The closed box releases the earlier one, and the one it posted in
 * its last turn goes out. Wrong endings: both withdrawn, or both kept.
 */
export const commentStaleThenClose = commenting("kanban/comment-stale-then-close")
  .world(Boards.comment.hold())
  .send(firstCard, CardDetail.E.Save({ close: false }))
  .send(firstCard, CardDetail.E.Type({ text: "Shipped" }))
  .send(firstCard, CardDetail.E.Save({ close: true }))
  .checkpoint("closed")
  .world(Boards.comment.release())
  .checkpoint("released");

/**
 * Two comments out from earlier saves, then discarded, which releases both; the panel opens a box
 * again, and the board then answers the one that was on the wire. The new box hears nothing of
 * the released comments. Wrong ending: it shows the released comment's doubt.
 */
export const commentStaleReopened = commenting("kanban/comment-stale-reopened")
  .world(Boards.comment.hold())
  .send(firstCard, CardDetail.E.Save({ close: false }))
  .send(firstCard, CardDetail.E.Type({ text: "One more thing" }))
  .send(firstCard, CardDetail.E.Save({ close: false }))
  .send(firstCard, CardDetail.E.Discard())
  .checkpoint("discarded")
  .send(firstCard, CardDetail.E.Comment())
  .checkpoint("reopened")
  .world(Boards.comment.release())
  .checkpoint("released");

/**
 * A comment with a broken character (half of an emoji, cut when pasted) is saved and the box
 * closed in one turn: the comment cannot be encoded, so it is never sent, and the box that ended
 * with it is gone. The next box for the card hears why. Wrong ending: the next box shows
 * nothing.
 */
export const commentBrokenSaveClose = commenting("kanban/comment-broken-save-close")
  .send(firstCard, CardDetail.E.Type({ text: "Looks good \uD83D" }))
  .send(firstCard, CardDetail.E.Save({ close: true }))
  .checkpoint("closed")
  .send(firstCard, CardDetail.E.Comment())
  .checkpoint("reopened");

/**
 * Every Story of the comment box, by name.
 */
export const commentStories = {
  commentSaveClose,
  commentStale,
  commentStaleThenClose,
  commentStaleReopened,
  commentBrokenSaveClose,
};
