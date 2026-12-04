import { definePresentation, Story } from "flow-state/testing";
import {
  composerOf,
  Inbox,
  inboxRef,
  liveSetup,
  Menu,
  menuRef,
  ReplyComposer,
} from "./machines.ts";
import { SupportFake, SupportServer } from "./services.ts";

const baseStory = (id: string) =>
  Story.app(liveSetup, { id, fixtures: [SupportFake], runRules: [] })
    .ensure(menuRef)
    .ensure(inboxRef);

const composer101 = composerOf("t-101");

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
  .ensure(composer101)
  .checkpoint("ready")
  .send(
    composer101,
    ReplyComposer.E.DraftChanged({
      body: "Refund #RF-209 issued to your card — please allow 2-3 business days.",
    }),
  )
  .checkpoint("drafted")
  .world(SupportServer.sendReply.hold({ at: "response" }))
  .send(composer101, ReplyComposer.E.SendReply({}))
  .checkpoint("sending")
  .world(SupportServer.sendReply.lose())
  .checkpoint("uncertain")
  .send(composer101, ReplyComposer.E.RetryReply({}))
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
      caption: "Five server-backed threads arrive via SupportDesk. Next: filter for \"billing\".",
      hold: "2.6 seconds",
    },
    {
      at: "filtered",
      caption: "Search narrows the queue to matching billing threads via QueryChanged.from.",
      hold: "2.6 seconds",
    },
    {
      at: "opened",
      caption: "Selecting Jonas Weber predicts unread=false on the Thread entity and opens detail.",
      hold: "2.6 seconds",
    },
    {
      at: "starred",
      caption: "Starring predicts starred=true on Thread via SupportDesk.toggleStar.",
      hold: "2.6 seconds",
    },
    {
      at: "archived",
      caption: "Archiving updates Thread.archived and clears selection cleanly.",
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
      caption: "Maya Lin's ReplyComposer is in OPEN.IDLE. Next: type a reply in the draft box.",
      hold: "2.6 seconds",
    },
    {
      at: "drafted",
      caption: "Draft saved on t-101's ReplyComposer; Send Reply unlocks once text is present.",
      hold: "2.6 seconds",
    },
    {
      at: "sending",
      caption: "ReplyComposer staged pendingBody and entered OPEN.SENDING; response held on wire...",
      hold: "2.8 seconds",
    },
    {
      at: "uncertain",
      caption: "Response dropped! Outcome.unknown moved ReplyComposer to OPEN.UNCERTAIN with Attempt ID.",
      hold: "3.2 seconds",
    },
    {
      at: "recovered",
      caption: "Retry Safely re-sends the exact Attempt ID, returns to IDLE, and refreshes Thread.",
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
      caption: "Menu is OPEN for t-102. Next: Close(escape-key) via handle.useCallback.",
      hold: "3.2 seconds",
    },
    {
      at: "escaped",
      caption: "Escape closed the thin Menu overlay cleanly without touching thread state.",
      hold: "2.6 seconds",
    },
    {
      at: "snoozeMenuOpen",
      caption: "Opening Priya Nair's row menu spotlights Snooze inside the Base UI popup.",
      hold: "2.8 seconds",
    },
    {
      at: "snoozed",
      caption: "Menu commits SupportDesk.snooze and closes — thread t-103 now shows Snoozed · Tomorrow 09:00.",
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
    badge: "entity + domain",
    summary: "Search inbox, open a thread, star it, archive it, and verify Archived view.",
    presentation: triageArchiveTour,
  },
  {
    id: "failed-retry",
    title: "Uncertain Reply & Safe Retry",
    badge: "OPEN.UNCERTAIN",
    summary: "Drop the reply response on the wire, enter UNCERTAIN with Attempt ID, and retry.",
    presentation: failedReplyRetryTour,
  },
  {
    id: "menu-callback",
    title: "Menu Overlay & Snooze",
    badge: "handle.useCallback",
    summary: "Open Base UI menu via handle.declare, dismiss via Escape, then snooze via domain.",
    presentation: menuCallbackTour,
  },
];
