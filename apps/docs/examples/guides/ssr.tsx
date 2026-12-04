// SSR guide
import { ProofFailed } from "./parts/proof.ts";

// [!region full]
import { dehydrate, type Hydration } from "flow-state/server";
import { FlowProvider, Hydrate, useActorByRef, useView } from "flow-state/react";
import { Story } from "flow-state/testing";
import { bankApp, BankFake, bankSetup, Deposit, depositActor } from "../bank/index.ts";
import { cardActor, cardSetup } from "./privacy.ts";

// [!region server-dehydrate]
const dehydrateDraft = () =>
  dehydrate(
    bankSetup,
    (runtime) => runtime.ensureActor(depositActor).send(Deposit.E.Review({ cents: 500 })), // [!code hl]
    { within: "1 second" },
  );
// [!endregion server-dehydrate]

// [!region client-hydrate]
function DraftBanner() {
  const actor = useActorByRef(depositActor, {});
  const state = useView(actor, (snapshot) => snapshot.state);
  const cents = useView(actor, (snapshot) => snapshot.memory.lastCents);

  return <span>{state === "OPEN.REVIEW" ? `Reviewing $${cents / 100}` : "Nothing to review"}</span>;
}

function DepositPage({ payload }: { readonly payload: Hydration<typeof bankApp> }) {
  return (
    <FlowProvider setup={bankSetup}>
      <Hydrate payload={payload}>
        <DraftBanner />
      </Hydrate>
    </FlowProvider>
  );
}
// [!endregion client-hydrate]

// [!region redacted-card]
const dehydrateCard = () =>
  dehydrate(cardSetup, (runtime) => void runtime.ensureActor(cardActor), { within: "1 second" });
// [!endregion redacted-card]

// [!region story-hydration]
export const renderedStory = Story.app(bankSetup, {
  id: "guide-ssr/render",
  fixtures: [BankFake],
  runRules: [],
})
  .ensure(depositActor)
  .send(depositActor, Deposit.E.Review({ cents: 500 }))
  .dehydrate("page", { within: "1 second" }); // [!code hl]

export const openedStory = Story.app(bankSetup, {
  id: "guide-ssr/open",
  fixtures: [BankFake],
  runRules: [],
})
  .hydrate(renderedStory, "page") // [!code hl]
  .send(depositActor, Deposit.E.Send({ cents: 500 }))
  .checkpoint("deposited");
// [!endregion story-hydration]
// [!endregion full]

const initialHydration = await dehydrateDraft();

export const ssrView = <DepositPage payload={initialHydration} />;

export const interactSsrView = async (container: Element) => {
  if (container.textContent.includes("Reviewing $5") === false)
    throw new ProofFailed({ message: `the draft was not hydrated: ${container.textContent}` });

  const card = await dehydrateCard();

  if (card.omitted.length === 0)
    throw new ProofFailed({ message: "the card actor was not omitted from the payload" });

  if (JSON.stringify(card).includes("4242"))
    throw new ProofFailed({ message: "the payload holds the card number" });
};
