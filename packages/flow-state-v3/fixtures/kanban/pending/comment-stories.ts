import { Story } from "../../../src/host/testing/index.ts";
import { board, workspace } from "../app.ts";
import { Workspace } from "../machines/workspace.ts";
import { Boards, BoardsFake } from "../server/boards.ts";
import { CardDetail } from "./card-detail.ts";
import { firstCard, kanbanCommentedSetup } from "./comment-app.ts";

/**
 * Ada signed in with the first card's panel open on the roadmap.
 */
export const commenting = (id: string) =>
  Story.app(kanbanCommentedSetup, { id, fixtures: [BoardsFake] })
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
 * Every Story of the comment box, by name.
 */
export const commentStories = { commentSaveClose, commentStale, commentStaleThenClose };
