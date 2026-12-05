import { Layer, Schema } from "effect";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { Fake, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "../../../src/index.ts";
import { OrdersLive } from "../adapters/orders.ts";
import { Line } from "../machines/order-form.ts";
import { OrdersFake } from "../server/orders.ts";

/**
 * The order form in a second release: its lines come first, the stock it read is no longer kept,
 * and a note is new.
 */
export const EditedOrderForm = definition({
  id: "Number/OrderForm",
  persist: true,
  states: ["EDITING"],
  events: { Note: { text: Schema.String } },
  memory: {
    lines: Flow.initial(Schema.Array(Line), []),
    order: Flow.input(Schema.String),
    note: Flow.initial(Schema.String, ""),
  },
});

/**
 * The second release's form: a note is written.
 */
export const EditedOrderFormMachine = machine(EditedOrderForm, ({ S }) => ({
  default: S.EDITING,
  on: { Note: { updateMemory: ({ event }) => ({ note: event.text }) } },
}));

/**
 * The order under the second release.
 */
export const editedBasket = actorRef(EditedOrderFormMachine, { order: "o-1" });

const editedSetup = runtimeSetup({
  app: app({ id: "number-input", machines: { orders: EditedOrderFormMachine } }),
  services: Layer.merge(OrdersLive("https://orders.example"), layerIndexedDb()),
  scope: "number-input",
  persistence: { captureMs: 0 },
});

/**
 * The second release over the store the first left: the order as it restores, then a note.
 */
export const orderEditedOver = (stored: ReadonlyMap<string, string>) =>
  Story.app(editedSetup, { id: "number-input/order-edited", fixtures: [OrdersFake], runRules })
    .world(...[...stored].map(([key, text]) => Fake.storage.put(key, text)))
    .reload({ reattach: false })
    .ensure(editedBasket)
    .checkpoint("restored")
    .send(editedBasket, EditedOrderForm.E.Note({ text: "Leave at the door" }))
    .checkpoint("noted");
