// Memory and states

// Prose: TBD

import { Option, Schema } from "effect"
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "flow-state"

// Prose: TBD

// Example: initial, input and private memory
export const Device = definition({
  id: "Docs/Device",
  states: ["READY"],
  events: {},
  memory: {
    userId: Flow.input(Schema.String),
    label: Flow.initial(Schema.String, "laptop"),
    token: Flow.private(Flow.initial(Schema.String, ""))
  }
})

// Prose: TBD

// Example: nested states
export const Player = definition({
  id: "Docs/Player",
  states: ["OFF", { ON: ["PLAYING", "PAUSED"] }],
  events: { Play: {}, Pause: {}, Resume: {}, Stop: {} },
  memory: { plays: Flow.initial(Schema.Number, 0) }
})

// Prose: TBD

// Example: transitions and history
export const PlayerMachine = machine(Player, ({ S }) => ({
  default: S.OFF,
  on: { Stop: S.OFF },
  states: {
    OFF: { on: { Play: S.ON, Resume: S.ON.history } },
    ON: {
      default: S.ON.PLAYING,
      states: {
        PLAYING: { on: { Pause: S.ON.PAUSED } },
        PAUSED: { on: { Resume: S.ON.PLAYING } }
      }
    }
  }
}))

// Prose: TBD

// Example: read the snapshot
const runtime = runtimeSetup({ app: app({ id: "player", machines: { player: PlayerMachine } }) }).construct()

export const snapshot = Option.getOrNull(runtime.ensureActor(actorRef(PlayerMachine, "player")).getSnapshot())

export const where = snapshot === null ? "none" : `${snapshot.state} ${snapshot.memory.plays}`
