// Start

// Prose: TBD

import { Schema } from "effect"
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "flow-state"
import { FlowProvider, useActor } from "flow-state/react"
import { Story } from "flow-state/testing"
import { inspect } from "flow-state/inspect"
import { layerIndexedDb } from "flow-state/persistence"
import { dehydrate } from "flow-state/server"

// Prose: TBD

// Example: the six routes
void [FlowProvider, useActor, Story, inspect, layerIndexedDb, dehydrate]

// Prose: TBD

// Example: a counter machine
export const Counter = definition({
  id: "Docs/Counter",
  states: ["IDLE"],
  events: { Add: { by: Schema.Number } },
  memory: { total: Flow.initial(Schema.Number, 0) }
})

export const CounterMachine = machine(Counter, ({ S }) => ({
  default: S.IDLE,
  states: {
    IDLE: {
      on: {
        Add: { updateMemory: ({ memory, event }) => ({ total: memory.total + event.by }) }
      }
    }
  }
}))

// Prose: TBD

// Example: an app and its setup
export const counterApp = app({ id: "counter", machines: { counter: CounterMachine } })
export const counterSetup = runtimeSetup({ app: counterApp })

// Prose: TBD

// Example: send an event to an actor
export const counter = actorRef(CounterMachine, "counter")
export const runtime = counterSetup.construct()
export const addOne = () => runtime.ensureActor(counter).send(Counter.E.Add({ by: 1 }))

// Prose: TBD

// Example: a Story of the counter app
export const addsUp = Story.app(counterSetup, { id: "counter/adds-up", fixtures: [], runRules: [] })
  .ensure(counter)
  .send(counter, Counter.E.Add({ by: 2 }))
  .checkpoint("added")
  .send(counter, Counter.E.Add({ by: 3 }))

// Example: run it
export const run = () => addsUp.run()
