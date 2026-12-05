import { definePresentation } from "../../../src/host/testing/index.ts";
import {
  mailArchive,
  mailArchiveClosed,
  mailEmptySearch,
  mailEscapeAfterSearch,
  mailEscapeCloses,
} from "../stories/mail.ts";

/**
 * The inbox tour: search, open Ada's row menu, archive her message.
 */
export const inboxTour = definePresentation(mailArchive, {
  scenes: [
    { at: "inbox", caption: "Two messages arrive" },
    { at: "results", caption: "A search finds both" },
    { at: "menuOpen", caption: "Ada's row menu opens" },
    { at: "archived", caption: "Her message is archived" },
  ],
});

/**
 * The inbox tour at a brisk pace, for a looping demo.
 */
export const inboxQuickTour = definePresentation(mailArchive, {
  scenes: inboxTour.scenes,
  pacing: { speed: 1, minDwell: "150 millis", maxWait: "300 millis" },
});

/**
 * The row menu alone: open, then archive.
 */
export const menuTour = definePresentation(mailArchive, {
  scenes: [{ at: "menuOpen" }, { at: "archived" }],
});

/**
 * A blank search, refused.
 */
export const emptySearchTour = definePresentation(mailEmptySearch, { scenes: [{ at: "inbox" }] });

/**
 * Bob's menu opens and Escape closes it.
 */
export const escapeTour = definePresentation(mailEscapeCloses, {
  scenes: [{ at: "open" }, { at: "closed" }],
});

/**
 * Bob's menu from the inbox: it opens, and Escape closes it.
 */
export const escapeFromInboxTour = definePresentation(mailEscapeCloses, {
  scenes: [{ at: "inbox" }, { at: "open" }, { at: "closed" }],
});

/**
 * Bob's menu stays open through a search, then Escape closes it.
 */
export const escapeAfterSearchTour = definePresentation(mailEscapeAfterSearch, {
  scenes: [{ at: "open" }, { at: "searched" }, { at: "closed" }],
});

/**
 * An archive no control on the screen could have sent: the player shows the gap.
 */
export const closedArchiveTour = definePresentation(mailArchiveClosed, {
  scenes: [{ at: "inbox" }],
});

/**
 * The same gap at the brisk pace.
 */
export const closedArchiveQuickTour = definePresentation(mailArchiveClosed, {
  scenes: [{ at: "inbox" }],
  pacing: inboxQuickTour.pacing,
});

/**
 * The mail presentations, by export name.
 */
export const mailPresentations = {
  inboxTour,
  inboxQuickTour,
  menuTour,
  emptySearchTour,
  escapeTour,
  escapeFromInboxTour,
  escapeAfterSearchTour,
  closedArchiveTour,
  closedArchiveQuickTour,
};
