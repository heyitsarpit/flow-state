import { acme, badge } from "../app.ts";
import { Badge } from "../machines/badge.ts";
import { Org } from "../machines/org.ts";
import { workspaceStory } from "./usual.ts";

/**
 * The organisation is named, then the team badge is pinged: the two header controls a presentation
 * points at, one of which a screen may hide.
 */
export const headerPresented = workspaceStory("session/header-presented")
  .ensure(acme)
  .ensure(badge)
  .checkpoint("header")
  .send(acme, Org.E.Rename({ name: "Acme" }))
  .checkpoint("named")
  .send(badge, Badge.E.Ping())
  .checkpoint("pinged");
