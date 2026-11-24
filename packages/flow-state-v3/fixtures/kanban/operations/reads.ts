import { Schema } from "effect";
import { resource } from "../../../src/index.ts";
import { WorkspaceApi } from "../services.ts";

/**
 * The boards of a workspace a card can move to, fresh for a minute and dropped once no menu
 * shows them.
 */
export const boards = resource({
  id: "Kanban/boards",
  input: { workspace: Schema.String },
  key: ["workspace"],
  services: [WorkspaceApi],
  staleTime: "1 minute",
  gcTime: 0,
  lookup: (input) => WorkspaceApi.use((api) => api.boards(input)),
});
