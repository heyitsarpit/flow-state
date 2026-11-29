// A first machine and app

// Prose: TBD

// Example: a counter machine
import { Schema } from "effect"
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "flow-state"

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

// Example: an app and its setup
export const counterApp = app({ id: "counter", machines: { counter: CounterMachine } })
export const counterSetup = runtimeSetup({ app: counterApp })

// Example: send an event to an actor
export const counter = actorRef(CounterMachine, "counter")
export const runtime = counterSetup.construct()
export const addOne = () => runtime.ensureActor(counter).send(Counter.E.Add({ by: 1 }))
