import { said, where, type Wording } from "./check-messages.ts";

// The codes of inspection: the Trace artifact's import, the inspector's sinks, type facts and the
// digest key.
type InspectionCode =
  | "CodecMalformed"
  | "CodecSchemaMismatch"
  | "TypeFactsUnavailable"
  | "InvalidInspectorCapacity"
  | "InspectorAlreadyAttached"
  | "InspectorSinkFailed"
  | "InvalidTraceRecord"
  | "InvalidLifecycleTransition"
  | "InvalidStoryEvidence"
  | "ArtifactIdentityMismatch"
  | "EvidenceUnavailable"
  | "NoDigestKey";

/**
 * How each inspection code's diagnostics read: part of Flow's one message table.
 */
export const INSPECTION_MESSAGES: { readonly [C in InspectionCode]: Wording<C> } = {
  CodecMalformed: (path, { reason, other }) =>
    said(
      `the bytes are not canonical JSON (${reason} at ${other ?? where(path)})`,
      "Pass the bytes trace.export wrote, unchanged.",
    ),
  CodecSchemaMismatch: (path, { name, other }) =>
    said(
      `the document does not match the Trace Schema at ${other ?? where(path)}: ${name ?? "a member is refused"}`,
      "Pass the bytes trace.export wrote, unchanged.",
    ),
  TypeFactsUnavailable: (path, { name }) =>
    said(
      `the deny codes of ${name ?? where(path)} need the app's type facts`,
      "Run flow graph, which reads the facts from source, or remove the guard's deny codes.",
    ),
  InvalidInspectorCapacity: (path, { name }) =>
    said(
      `the inspector capacity ${name ?? where(path)} is not a whole number from 0 up`,
      "Pass a finite whole number of records, or omit capacity for the default.",
    ),
  InspectorAlreadyAttached: (path) =>
    said(
      `${where(path)} is already attached to a Runtime`,
      "Attach a new callback, or dispose the first attachment and attach a new one.",
    ),
  InspectorSinkFailed: (path, { name }) =>
    said(
      `the inspector callback threw on record ${name ?? where(path)} and was detached`,
      "Fix the callback so it does not throw, then attach a new one.",
    ),
  InvalidTraceRecord: (path, { name }) =>
    said(
      `the Trace is not valid: ${name ?? where(path)}`,
      "Pass the bytes trace.export wrote, unchanged.",
    ),
  InvalidLifecycleTransition: (path, { name }) =>
    said(
      `the Trace's lifecycle moves out of order: ${name ?? where(path)}`,
      "Pass the bytes trace.export wrote, unchanged.",
    ),
  InvalidStoryEvidence: (path, { name }) =>
    said(
      `the Trace's outcome contradicts its evidence: ${name ?? where(path)}`,
      "Pass the bytes trace.export wrote, unchanged.",
    ),
  ArtifactIdentityMismatch: (path, { name, other }) =>
    said(
      `the Traces are of different apps or builds: ${name ?? where(path)} against ${other ?? "another"}`,
      "Compare Traces of one app at one fingerprint and version.",
    ),
  EvidenceUnavailable: (path, { name }) =>
    said(
      `the evidence for ${name ?? where(path)} was dropped before the window began`,
      "Attach the inspector before ready(), or raise its capacity.",
    ),
  NoDigestKey: () =>
    said(
      "no digestKey is set, so sensitive values print as #xxxx digests that differ from run to run",
      "Set digestKey in defineConfig to make digests repeat across runs.",
    ),
};
