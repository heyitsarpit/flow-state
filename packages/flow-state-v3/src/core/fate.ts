import { Data } from "effect";
import type { ReportCode, SendDrop } from "./evidence.ts";

/**
 * What the boot made of a stored key it did not read as a live record: a position it resets (it
 * failed its structure, or names a state or holds a memory field the machine no longer reads), a
 * key it keeps byte for byte (another format's key, a group holding a newer format, a work side
 * that failed its structure, a machine no longer declared, a name that does not read, a machine
 * declared with `persist: false`), or a lazy machine's key that waits for adoption; with what
 * failed. A key with no fate is live. Fates are derived again at each boot and never saved.
 */
export type Fate = Data.TaggedEnum<{
  Reset: { why: "Structure" | "State" | "Memory"; detail: string };
  Kept: {
    why: "Foreign" | "Newer" | "Orphan" | "Name" | "Structure" | "NotPersisted";
    detail: string;
  };
  Dormant: { detail: string };
}>;

/**
 * Constructors and matchers for {@link Fate}.
 */
export const Fate = Data.taggedEnum<Fate>();

/**
 * A key the boot did not read: its fate and the one code it is reported, shown and refused under,
 * judged once at the boot (Records S10).
 */
export type Unread = { readonly fate: Fate; readonly code: ReportCode };

/**
 * Whether a fate keeps its key's bytes: capture never writes over it, and only forget removes it.
 */
export const keepsBytes = (fate: Fate) => !Fate.$is("Reset")(fate);

/**
 * Whether a key is kept because its machine is now declared with `persist: false`: the identity
 * runs as any unpersisted one, and nothing of the key is read or written.
 */
export const notPersisted = (fate: Fate) => Fate.$is("Kept")(fate) && fate.why === "NotPersisted";

/**
 * The code a key the boot did not read is shown and refused under: its boot report's, where the
 * report names an unread record (RecordKept, RecordShapeChanged), else RecordUndecodable.
 */
export const unreadCode = ({ code }: Unread) =>
  code === "RecordKept" || code === "RecordShapeChanged" ? code : ("RecordUndecodable" as const);

/**
 * Why a send to an identity with no actor but a key the boot did not read is dropped: the key's
 * code, or no record for a machine no longer persisted.
 */
// RETURN_TYPE: a SendDrop, the evidence's union, whichever branch decides it.
export const dropOf = (unread: Unread): SendDrop =>
  notPersisted(unread.fate) ? "NoRecord" : unreadCode(unread);

/**
 * A fate's reason as snapshots show it: what failed.
 */
export const fateText = (fate: Fate) => fate.detail;
