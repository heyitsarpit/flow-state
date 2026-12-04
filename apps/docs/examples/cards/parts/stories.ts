import { Story } from "flow-state/testing";
import { BankFake, BankServer } from "../../bank/parts/fake.ts";
import { noUnhandled, SLOW_WIRE } from "../../bank/parts/stories.ts";
import { AccountFake, AccountServer } from "./account.ts";
import { Lanes, lanes, lanesSetup } from "./lanes.ts";

// Three fast clicks, 400 ms apart, on all four lanes of the same slow connection. A late word acts
// on the next call that reaches the server, so each lane holds one per call it expects to send.
const click = (story: ReturnType<typeof lanesStory>) =>
  story
    .send(lanes, Lanes.E.Send({ cents: 500 }))
    .send(lanes, Lanes.E.Save({ theme: "dark" }))
    .send(lanes, Lanes.E.Move({ cents: 500 }))
    .send(lanes, Lanes.E.Rename({ label: "Rainy day" }));

const lanesStory = () =>
  Story.app(lanesSetup, {
    id: "cards/lanes",
    fixtures: [BankFake, AccountFake],
    runRules: [noUnhandled],
  })
    .ensure(lanes)
    .world(
      BankServer.deposit.late(SLOW_WIRE),
      AccountServer.saveSettings.late(SLOW_WIRE),
      AccountServer.saveSettings.late(SLOW_WIRE),
      AccountServer.transfer.late(SLOW_WIRE),
      AccountServer.transfer.late(SLOW_WIRE),
      AccountServer.transfer.late(SLOW_WIRE),
      AccountServer.rename.late(SLOW_WIRE),
      AccountServer.rename.late(SLOW_WIRE),
      AccountServer.rename.late(SLOW_WIRE),
    );

export const threeFastClicks = click(
  click(click(lanesStory()).advance("400 millis")).advance("400 millis"),
)
  .advance("5 seconds")
  .checkpoint("end");
