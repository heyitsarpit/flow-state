import { createElement as h } from "react";
import { hydrateRoot } from "react-dom/client";
import { Document } from "./page.js";

hydrateRoot(
  document,
  h(Document, { payloadText: document.getElementById("payload").textContent, waits: undefined }),
);
