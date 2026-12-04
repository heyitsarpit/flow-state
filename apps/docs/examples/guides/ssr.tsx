// SSR guide
import assert from "node:assert/strict";
import { act } from "react";
import { Redacted, Schema } from "effect";
import { actorRef, app, definition, Flow, machine, runtimeSetup } from "flow-state";
import { FlowProvider, Hydrate, useActorByRef, useView } from "flow-state/react";
import { dehydrate, type Hydration } from "flow-state/server";
import { Story } from "flow-state/testing";

// [!region server-dehydrate]
export const Account = definition({
  id: "Guide/SsrAccount",
  states: ["READY"],
  events: { SetBalance: { cents: Schema.Number } },
  memory: { balanceCents: Flow.initial(Schema.Number, 12_500) },
});

export const AccountMachine = machine(Account, ({ S }) => ({
  default: S.READY,
  states: {
    READY: {
      on: { SetBalance: { updateMemory: ({ event }) => ({ balanceCents: event.cents }) } },
    },
  },
}));

export const accountActor = actorRef(AccountMachine, "main");
export const bankApp = app({ id: "guide/ssr-bank", machines: { account: AccountMachine } });
export const setup = runtimeSetup({ app: bankApp });

const runDehydrate = () =>
  dehydrate(
    setup,
    (runtime) => void runtime.ensureActor(accountActor), // [!code hl]
    { within: "1 second" },
  );
// [!endregion server-dehydrate]

// [!region client-hydrate]
function AccountBalance() {
  const actor = useActorByRef(accountActor, {});
  const cents = useView(actor, (snapshot) => snapshot.memory.balanceCents);

  return <span>Balance: ${cents / 100}</span>;
}

function AccountPage({ payload }: { readonly payload: Hydration<typeof bankApp> }) {
  const hydrated = <Hydrate payload={payload}>{<AccountBalance />}</Hydrate>; // [!code hl]

  return <FlowProvider setup={setup}>{hydrated}</FlowProvider>;
}
// [!endregion client-hydrate]

// [!region redacted-card]
export const Card = definition({
  id: "Guide/SsrCard",
  states: ["EMPTY"],
  events: {},
  memory: {
    cardNumber: Flow.initial(Schema.Redacted(Schema.String), Redacted.make("")),
  },
});

export const CardMachine = machine(Card, ({ S }) => ({ default: S.EMPTY, states: { EMPTY: {} } }));
export const cardActor = actorRef(CardMachine, "main");

export const cardSetup = runtimeSetup({
  app: app({ id: "guide/ssr-card", machines: { card: CardMachine } }),
});

const runSafePayload = () =>
  dehydrate(cardSetup, (runtime) => void runtime.ensureActor(cardActor), { within: "1 second" });
// [!endregion redacted-card]

// [!region story-hydration]
export const ssrStorySetup = runtimeSetup({ app: bankApp });

export const renderedStory = Story.app(ssrStorySetup, {
  id: "guide-ssr/render",
  fixtures: [],
  runRules: [],
})
  .ensure(accountActor)
  .dehydrate("page", { within: "1 second" }); // [!code hl]

const initialHydration: Hydration<typeof bankApp> = await runDehydrate();

export const openedStory = Story.app(ssrStorySetup, {
  id: "guide-ssr/open",
  fixtures: [],
  runRules: [],
})
  .hydrate(renderedStory, "page") // [!code hl]
  .send(accountActor, Account.E.SetBalance({ cents: 20_000 }))
  .checkpoint("updated");
// [!endregion story-hydration]

export const ssrView = <AccountPage payload={initialHydration} />;

export const interactSsrView = async (container: HTMLElement) => {
  assert.ok(container.textContent.includes("$125"));
  const safe = await runSafePayload();
  assert.ok(JSON.stringify(safe).length > 0);
  await act(async () => {
    const ran = await openedStory.run();
    assert.equal(ran.checkpoints.updated.read(accountActor)?.memory.balanceCents, 20_000);
  });
};
