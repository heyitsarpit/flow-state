import { actorRef, app, runtimeSetup } from "../../src/index.ts";
import { layerIndexedDb } from "../../src/host/persistence.ts";
import { InboxMachine } from "./machines/inbox.ts";
import { MailSearchMachine } from "./machines/mail-search.ts";
import { RowMenuMachine } from "./machines/row-menu.ts";

/**
 * The inbox's search box.
 */
export const mailSearch = actorRef(MailSearchMachine, "main");

/**
 * The actions menu shared by the inbox's rows.
 */
export const rowMenu = actorRef(RowMenuMachine, "main");

/**
 * The workspace's mail screen: the inbox, its search box and its row menu.
 */
export const mailApp = app({
  id: "workspace",
  machines: { inbox: InboxMachine, mailSearch: MailSearchMachine, rowMenu: RowMenuMachine },
});

/**
 * The mail screen's Runtime setup.
 */
export const mailSetup = runtimeSetup({
  app: mailApp,
  services: layerIndexedDb(),
  scope: "workspace",
  persistence: { captureMs: 0 },
});
