// A first Story

// Prose: TBD

// Example: a Story of the counter app
import { Schema } from "effect"
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "flow-state"
import { Story } from "flow-state/testing"

const Counter = definition({
  id: "Docs/Counter",
  states: ["IDLE"],
  events: { Add: { by: Schema.Number } },
  memory: { total: Flow.initial(Schema.Number, 0) }
})

const CounterMachine = machine(Counter, ({ S }) => ({
  default: S.IDLE,
  states: {
    IDLE: {
      on: {
        Add: { updateMemory: ({ memory, event }) => ({ total: memory.total + event.by }) }
      }
    }
  }
}))

const counter = actorRef(CounterMachine, "counter")
const setup = runtimeSetup({ app: app({ id: "counter", machines: { counter: CounterMachine } }) })

export const addsUp = Story.app(setup, { id: "counter/adds-up", fixtures: [], runRules: [] })
  .ensure(counter)
  .send(counter, Counter.E.Add({ by: 2 }))
  .checkpoint("added")
  .send(counter, Counter.E.Add({ by: 3 }))

// Example: run it
export const run = () => addsUp.run()
