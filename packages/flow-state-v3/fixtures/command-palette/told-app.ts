import { Layer } from "effect";
import { layerIndexedDb } from "../../src/host/persistence.ts";
import { actorRef, app, runtimeSetup } from "../../src/index.ts";
import { AppCommands } from "./adapters/commands.ts";
import { MenuMachine } from "./machines/menu.ts";
import { PaletteMachine } from "./machines/palette.ts";

/**
 * The palette app grown with the command menu a view opens beside its editor: the shared palette,
 * which tells the page what ran, and the menu, a local actor each view makes with its own
 * commands.
 */
export const paletteTold = app({
  id: "palette",
  machines: { palette: PaletteMachine, menu: MenuMachine },
});

/**
 * Its real setup: persisted, each capture written at once.
 */
export const paletteToldSetup = runtimeSetup({
  app: paletteTold,
  services: Layer.merge(AppCommands, layerIndexedDb()),
  scope: "palette",
  persistence: { captureMs: 0 },
});

/**
 * The page's palette, which tells it what ran.
 */
export const told = actorRef(PaletteMachine, "palette-1");
