import { Fake, Story } from "../../../src/host/testing/index.ts";
import { Cards } from "../domain/cards-server.ts";
import { kanbanFakes } from "../server/fakes.ts";
import { runRules } from "../../rules.ts";
import { kanbanSetup, workspace } from "../app.ts";
import { Board } from "../machines/board.ts";
import { Workspace } from "../machines/workspace.ts";
import { roadmap } from "./usual.ts";

/**
 * A stress run of the board's samples from seed 36, printed by the generator and pasted here. The
 * reload sweep and the bench run it as any Story.
 */
export const seededStress = Story.app(kanbanSetup, {
  id: "kanban-board/stress-36",
  fixtures: kanbanFakes,
  runRules,
})
  .world(Cards.lock({ column: "done" }))
  .ensure(workspace)
  .world(Fake.storage.hold())
  .ensure(roadmap)
  .send(
    roadmap,
    Board.E.MoveCard({ card: "c1", from: "todo", to: "done", title: "Spec", position: 0 }),
  )
  .send(
    roadmap,
    Board.E.MoveCard({ card: "c1", from: "todo", to: "done", title: "Spec", position: 0 }),
  )
  .hide()
  .send(workspace, Workspace.E.SignIn({ member: "ada" }))
  .send(roadmap, Board.E.ShowBoard())
  .send(
    roadmap,
    Board.E.MoveCard({ card: "c1", from: "todo", to: "done", title: "Spec", position: 0 }),
  )
  .show()
  .send(roadmap, Board.E.AddCard({ column: "", id: "c1", title: "Spec" }))
  .reload({ reattach: false })
  .hide()
  .send(roadmap, Board.E.AddColumn({ id: "", title: "" }))
  .send(roadmap, Board.E.AddItem({ card: "c1", id: "i2", text: "Sign", signOff: true }))
  .send(roadmap, Board.E.AddCard({ column: "todo", id: "c1", title: "Again" }))
  .send(roadmap, Board.E.RemoveCard({ column: "todo", id: "c1" }))
  .send(roadmap, Board.E.ShowBoard())
  .send(roadmap, Board.E.Filter({ text: "" }))
  .show()
  .send(roadmap, Board.E.CheckAll({ card: "" }))
  .send(roadmap, Board.E.AddColumn({ id: "", title: "" }))
  .world(Fake.network.offline())
  .hide()
  .dispose(workspace, { how: "forget" })
  .send(roadmap, Board.E.Filter({ text: "" }))
  .freeze()
  .resume()
  .disposeRuntime()
  .reload()
  .advance("7 millis")
  .send(roadmap, Board.E.AddColumn({ id: "todo", title: "To do" }))
  .advance("20 millis")
  .send(roadmap, Board.E.ShowBoard())
  .advance("3 millis")
  .send(workspace, Workspace.E.SignIn({ member: "ada" }))
  .send(roadmap, Board.E.Comment({ card: "c1", text: "" }))
  .advance("16 millis")
  .send(roadmap, Board.E.AddCard({ column: "todo", id: "c1", title: "Again" }))
  .send(roadmap, Board.E.AddCard({ column: "todo", id: "c1", title: "Again" }))
  .send(roadmap, Board.E.AddCard({ column: "todo", id: "c1", title: "Spec" }))
  .send(roadmap, Board.E.ShowTable())
  .send(roadmap, Board.E.Filter({ text: "" }))
  .send(
    roadmap,
    Board.E.MoveCard({ card: "c1", from: "todo", to: "done", title: "Spec", position: 0 }),
  )
  .send(
    roadmap,
    Board.E.MoveCard({ card: "c1", from: "todo", to: "done", title: "Spec", position: 0 }),
  )
  .send(roadmap, Board.E.AddColumn({ id: "", title: "" }))
  .send(roadmap, Board.E.AddItem({ card: "c1", id: "i1", text: "", signOff: false }))
  .advance("5 millis")
  .send(roadmap, Board.E.AddCard({ column: "todo", id: "c1", title: "" }))
  .advance("2 millis")
  .send(roadmap, Board.E.Comment({ card: "c1", text: "" }))
  .advance("17 millis")
  .send(roadmap, Board.E.CheckAll({ card: "c1" }))
  .hide()
  .send(roadmap, Board.E.AddCard({ column: "todo", id: "c1", title: "Spec" }))
  .advance("18 millis")
  .send(roadmap, Board.E.RemoveCard({ column: "todo", id: "c1" }))
  .send(
    roadmap,
    Board.E.MoveCard({ card: "", from: "todo", to: "done", title: "Spec", position: 0 }),
  )
  .send(roadmap, Board.E.AddItem({ card: "c1", id: "i2", text: "Sign", signOff: true }))
  .send(roadmap, Board.E.AddItem({ card: "c1", id: "i1", text: "", signOff: false }))
  .send(roadmap, Board.E.AddColumn({ id: "todo", title: "To do" }))
  .send(roadmap, Board.E.RemoveCard({ column: "todo", id: "c1" }))
  .world(Fake.storage.refuseLoad())
  .reload({ reattach: false })
  .advance("4 millis")
  .send(roadmap, Board.E.AddItem({ card: "c1", id: "i2", text: "Sign", signOff: true }))
  .advance("10 millis")
  .send(
    roadmap,
    Board.E.MoveCard({ card: "c1", from: "todo", to: "done", title: "Spec", position: 0 }),
  )
  .send(roadmap, Board.E.Filter({ text: "" }))
  .send(workspace, Workspace.E.SignIn({ member: "" }))
  .hide()
  .show()
  .send(workspace, Workspace.E.SignIn({ member: "ada" }))
  .hide()
  .send(roadmap, Board.E.AddItem({ card: "c1", id: "i1", text: "", signOff: false }))
  .send(
    roadmap,
    Board.E.MoveCard({ card: "c1", from: "todo", to: "done", title: "Spec", position: 0 }),
  )
  .send(roadmap, Board.E.AddItem({ card: "c1", id: "i2", text: "Sign", signOff: true }))
  .send(roadmap, Board.E.AddItem({ card: "c1", id: "i1", text: "", signOff: false }))
  .send(roadmap, Board.E.Filter({ text: "" }))
  .advance("20 millis")
  .send(roadmap, Board.E.Comment({ card: "c1", text: "" }))
  .send(roadmap, Board.E.Comment({ card: "c1", text: "" }))
  .show()
  .send(roadmap, Board.E.AddCard({ column: "todo", id: "c1", title: "Spec" }))
  .advance("15 millis")
  .send(workspace, Workspace.E.SignIn({ member: "ada" }))
  .send(roadmap, Board.E.AddColumn({ id: "", title: "" }))
  .send(roadmap, Board.E.CheckAll({ card: "nowhere" }))
  .advance("8 millis")
  .send(roadmap, Board.E.CheckAll({ card: "c1" }))
  .hide()
  .advance("7 millis")
  .send(
    roadmap,
    Board.E.MoveCard({ card: "", from: "todo", to: "done", title: "Spec", position: 0 }),
  )
  .send(roadmap, Board.E.AddCard({ column: "todo", id: "c1", title: "Spec" }))
  .send(roadmap, Board.E.Comment({ card: "c1", text: "" }))
  .advance("15 millis")
  .show()
  .advance("15 millis")
  .hide()
  .advance("56458 millis")
  .world(Fake.network.online())
  .advance("2 minutes")
  .advance("2 minutes");
