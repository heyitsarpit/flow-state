import { said, where, type Wording } from "./check-messages.ts";

// The codes of server data: capture on the server, the client's gate and its lazy entries' loads.
type HydrationCode =
  | "EntryMismatch"
  | "EntryLoadFailed"
  | "DehydratePersistentSetup"
  | "DehydrateUnsettled"
  | "ConcurrentCapture"
  | "DehydrateCommitInFlight"
  | "HydrateOutsideProvider"
  | "HydrationCrossRequest"
  | "HydrationScopeMismatch"
  | "HydrationIncompatible"
  | "HydrationMalformed"
  | "HydrationRejected"
  | "ServerOnlyImport";

/**
 * How each server-data code's diagnostics read: part of Flow's one message table.
 */
export const HYDRATION_MESSAGES: { readonly [C in HydrationCode]: Wording<C> } = {
  EntryMismatch: (path, { name, other }) =>
    said(
      `the lazy entry ${name ?? where(path)} was given ${other ?? "another machine"}`,
      "Load the machine whose definition id is the entry's id, from one module only.",
    ),
  EntryLoadFailed: (path, { name, other }) =>
    said(
      `the lazy entry ${name ?? where(path)} did not load: ${other ?? "its import rejected"}`,
      "Check that the entry's import() resolves in this build.",
    ),
  DehydratePersistentSetup: (path, { name }) =>
    said(
      `dehydrate was given ${name ?? where(path)}, a setup that saves`,
      "Build the server render's setup with no persistence: a server saves nothing.",
    ),
  DehydrateUnsettled: (path, { name, other }) =>
    said(
      `the server's capture was not settled within its bound: ${name ?? where(path)}${other === undefined ? "" : ` (${other})`}`,
      "Raise within, or let the client read what the server did not.",
    ),
  ConcurrentCapture: (path, { name }) =>
    said(
      `a capture of ${name ?? where(path)} overlapped another`,
      "Capture once per Runtime at a time.",
    ),
  DehydrateCommitInFlight: (path, { name, other }) =>
    said(
      `a commit of ${name ?? where(path)} was in flight when the server captured${other === undefined ? "" : ` (${other})`}`,
      "The client never sends it: let the server's answer land before capture, or show it pending.",
    ),
  HydrateOutsideProvider: (path, { name }) =>
    said(
      `${name ?? where(path)} was hydrated outside a Runtime provider`,
      "Render the Hydrate boundary inside the provider of the Runtime it fills.",
    ),
  HydrationCrossRequest: (path, { name }) =>
    said(
      `a payload of another request reached ${name ?? where(path)} before it was ready`,
      "Give a first load the payloads of its own request only.",
    ),
  HydrationScopeMismatch: (path, { name, other }) =>
    said(
      `a payload of scope ${other ?? "another scope"} reached ${name ?? where(path)}`,
      "Hydrate a Runtime with payloads captured for its own scope.",
    ),
  HydrationIncompatible: (path, { name }) =>
    said(
      `the payload was captured by another build of ${name ?? where(path)}`,
      "Deploy the server and the client from one build; the client reads its own data meanwhile.",
    ),
  HydrationMalformed: (path, { name, other }) =>
    said(
      `the payload for ${name ?? where(path)} does not decode${other === undefined ? "" : `: ${other}`}`,
      "Pass the payload dehydrate gave, unedited.",
    ),
  HydrationRejected: (path, { name, other }) =>
    said(
      `the payload for ${name ?? where(path)} was refused at admission${other === undefined ? "" : `: ${other}`}`,
      "Check the record the report names against this build's definitions.",
    ),
  ServerOnlyImport: (path, { name }) =>
    said(
      `${name ?? where(path)} runs only on the server`,
      "Import flow-state/server only in a Server Component, action or route handler.",
    ),
};
