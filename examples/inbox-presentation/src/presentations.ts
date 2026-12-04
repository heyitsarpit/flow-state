import { definePresentation, Story } from "flow-state/testing";
import { Inbox, inboxRef, liveSetup, Menu, menuRef } from "./machines.ts";
import { SupportFake, SupportServer } from "./services.ts";

const baseStory = (id: string) =>
  Story.app(liveSetup, { id, fixtures: [SupportFake], runRules: [] })
    .ensure(menuRef)
    .ensure(inboxRef);

export const triageArchiveStory = baseStory("support-desk/triage-and-archive")
  .checkpoint("inbox")
  .send(inboxRef, Inbox.E.QueryChanged({ query: "billing" }))
  .checkpoint("filtered")
  .send(inboxRef, Inbox.E.SelectThread({ threadId: "t-102" }))
  .checkpoint("opened")
  .send(inboxRef, Inbox.E.ToggleStar({ threadId: "t-102" }))
  .checkpoint("starred")
  .send(inboxRef, Inbox.E.Archive({ threadId: "t-102" }))
  .checkpoint("archived")
  .send(inboxRef, Inbox.E.FilterChanged({ filter: "archived" }))
  .checkpoint("inArchive");

export const failedReplyRetryStory = baseStory("support-desk/failed-reply-retry")
  .checkpoint("ready")
  .send(
    inboxRef,
    Inbox.E.DraftChanged({
      threadId: "t-101",
      body: "Refund #RF-209 issued to your card — please allow 2-3 business days.",
    }),
  )
  .checkpoint("drafted")
  .world(SupportServer.sendReply.hold({ at: "response" }))
  .send(
    inboxRef,
    Inbox.E.SendReply({
      threadId: "t-101",
      body: "Refund #RF-209 issued to your card — please allow 2-3 business days.",
    }),
  )
  .checkpoint("sending")
  .world(SupportServer.sendReply.lose())
  .checkpoint("failed")
  .send(inboxRef, Inbox.E.RetryReply({ threadId: "t-101" }))
  .checkpoint("recovered");

export const menuCallbackStory = baseStory("support-desk/menu-callback-escape")
  .checkpoint("inbox")
  .send(menuRef, Menu.E.Open({ threadId: "t-102" }))
  .checkpoint("menuOpen")
  .send(menuRef, Menu.E.Close({ threadId: "t-102", reason: "escape-key" }))
  .checkpoint("escaped")
  .send(menuRef, Menu.E.Open({ threadId: "t-103" }))
  .checkpoint("snoozeMenuOpen")
  .send(menuRef, Menu.E.Snooze({ threadId: "t-103", until: "Tomorrow 09:00" }))
  .checkpoint("snoozed");

export const triageArchiveTour = definePresentation(triageArchiveStory, {
  scenes: [
    {
      at: "inbox",
      caption: "Five active customer threads arrive. Next: filter the inbox for \"billing\".",
      hold: "2.6 seconds",
    },
    {
      at: "filtered",
      caption: "Search narrows the queue to matching billing threads via QueryChanged.from.",
      hold: "2.6 seconds",
    },
    {
      at: "opened",
      caption: "Selecting Jonas Weber marks his thread read and loads it in the detail pane.",
      hold: "2.6 seconds",
    },
    {
      at: "starred",
      caption: "Starring flags the thread for follow-up — spotlight matches the exact row button.",
      hold: "2.6 seconds",
    },
    {
      at: "archived",
      caption: "Archiving moves the thread out of the Open queue and shifts selection smoothly.",
      hold: "2.6 seconds",
    },
    {
      at: "inArchive",
      caption: "Switching to Archived reveals the archived thread, ready to restore anytime.",
      hold: "3.2 seconds",
    },
  ],
  pacing: { speed: 1, minDwell: "1.8 seconds", maxWait: "3 seconds" },
});

export const failedReplyRetryTour = definePresentation(failedReplyRetryStory, {
  scenes: [
    {
      at: "ready",
      caption: "Maya Lin's urgent refund thread is open. Next: compose a reply in the draft box.",
      hold: "2.6 seconds",
    },
    {
      at: "drafted",
      caption: "Draft saved on the thread; Send Reply unlocks automatically once text is present.",
      hold: "2.6 seconds",
    },
    {
      at: "sending",
      caption: "Server received the write, but the HTTP response is held on the wire...",
      hold: "2.8 seconds",
    },
    {
      at: "failed",
      caption: "Response dropped! Outcome.unknown preserves the exact Attempt ID for safe retry.",
      hold: "3.2 seconds",
    },
    {
      at: "recovered",
      caption: "Retry Safely re-sends the same Attempt ID — idempotency prevents duplicate replies.",
      hold: "3.2 seconds",
    },
  ],
  pacing: { speed: 1, minDwell: "1.8 seconds", maxWait: "3 seconds" },
});

export const menuCallbackTour = definePresentation(menuCallbackStory, {
  scenes: [
    {
      at: "inbox",
      caption: "Row triggers use handle.declare(menu, Open) while Base UI manages popup focus.",
      hold: "2.6 seconds",
    },
    {
      at: "menuOpen",
      caption: "Menu open! Next step is Close(escape-key), wired via handle.useCallback (SentByCallback).",
      hold: "3.2 seconds",
    },
    {
      at: "escaped",
      caption: "Escape dismissed the menu cleanly through the held callback without re-rendering siblings.",
      hold: "2.6 seconds",
    },
    {
      at: "snoozeMenuOpen",
      caption: "Opening Priya Nair's row menu spotlights the Snooze action inside the Base UI popup.",
      hold: "2.8 seconds",
    },
    {
      at: "snoozed",
      caption: "MenuMachine closes and stores the snooze — thread t-103 now shows Snoozed · Tomorrow 09:00.",
      hold: "3.2 seconds",
    },
  ],
  pacing: { speed: 1, minDwell: "1.8 seconds", maxWait: "3 seconds" },
});

export type TourSpec = {
  readonly id: string;
  readonly title: string;
  readonly badge: string;
  readonly summary: string;
  readonly presentation:
    | typeof triageArchiveTour
    | typeof failedReplyRetryTour
    | typeof menuCallbackTour;
};

export const TOURS: ReadonlyArray<TourSpec> = [
  {
    id: "triage-archive",
    title: "Triage & Archive Flow",
    badge: "handle + .from",
    summary: "Search inbox, open a thread, star it, archive it, and verify Archived view.",
    presentation: triageArchiveTour,
  },
  {
    id: "failed-retry",
    title: "Failed Reply & Safe Retry",
    badge: "Fake + Attempt ID",
    summary: "Drop the reply response on the wire, show held Attempt ID, and retry idempotently.",
    presentation: failedReplyRetryTour,
  },
  {
    id: "menu-callback",
    title: "Menu Callback & Escape",
    badge: "handle.useCallback",
    summary: "Open Base UI menu via handle.declare, dismiss via Escape callback, then snooze.",
    presentation: menuCallbackTour,
  },
];
