import { Layer } from "effect";
import { layerIndexedDb } from "../../src/host/persistence.ts";
import { actorRef, app, runtimeSetup } from "../../src/index.ts";
import { DocsLive } from "./adapters/docs.ts";
import { ImagesLive } from "./adapters/images.ts";
import { LibraryMachine } from "./machines/library.ts";
import { DocumentMachine } from "./machines/document.ts";

/**
 * The plan document, with its sections.
 */
export const sectioned = actorRef(DocumentMachine, { id: "doc-1" });

/**
 * The draft app grown with sections, under the draft's app id.
 */
export const sectionsApp = app({
  id: "draft",
  machines: { library: LibraryMachine, document: DocumentMachine },
});

/**
 * The grown app's real setup: the documents service over HTTP, persisted, each capture written at
 * once.
 */
export const sectionsSetup = runtimeSetup({
  app: sectionsApp,
  services: Layer.mergeAll(
    DocsLive("https://docs.example"),
    ImagesLive("https://images.example"),
    layerIndexedDb(),
  ),
  scope: "draft",
  persistence: { captureMs: 0 },
});
