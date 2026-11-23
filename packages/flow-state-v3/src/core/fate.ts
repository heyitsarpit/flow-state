import { Data } from "effect";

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
 * Whether a fate keeps its key's bytes: capture never writes over it, and only forget removes it.
 */
export const keepsBytes = (fate: Fate) => !Fate.$is("Reset")(fate);

/**
 * Whether a key is kept because its machine is now declared with `persist: false`: the identity
 * runs as any unpersisted one, and nothing of the key is read or written.
 */
export const notPersisted = (fate: Fate) => Fate.$is("Kept")(fate) && fate.why === "NotPersisted";

/**
 * A fate's reason as snapshots show it: what failed.
 */
export const fateText = (fate: Fate) => fate.detail;
