/**
 * What a host event acts on: the store, the page, the lock, a fake server, or the clock.
 */
export type Resource = "store" | "page" | "lock" | "server" | "clock";

/**
 * One environmental event a Story can script: its word, the resource it acts on, whether the
 * Runtime hears it as an Input through its host, and whether the store stays honest under it.
 */
export type HostEvent = {
  readonly word: string;
  readonly resource: Resource;
  readonly heard: boolean;
  readonly honest: boolean;
};

// RETURN_TYPE: the exported HostEvent contract, which the literals alone would narrow.
const event = (word: string, resource: Resource, heard: boolean, honest = true): HostEvent => ({
  word,
  resource,
  heard,
  honest,
});

/**
 * The one host-event alphabet: every event of a Story's world as data.
 *
 * **Details**
 *
 * The store words are each batch's answer (`land`, `refuse`, `release`), a held batch (`hold`), a
 * closed connection (`close`), a refused load, a dying open's fate (`fateAbort`, `fateLand`), and
 * the two dishonest words, `lostAcked` and `wipe`, under which what the store acknowledged is gone.
 * The page words are `hide`, `show`, the death's `pagehide` or `crash`, and `freeze` and `resume`,
 * which the host never hears: the hide has already run on the way to a freeze, and a frozen page
 * runs no task. Generated runs draw every honest word.
 */
export const HOST_EVENTS: ReadonlyArray<HostEvent> = [
  event("land", "store", true),
  event("refuse", "store", true),
  event("hold", "store", false),
  event("release", "store", true),
  event("close", "store", true),
  event("refuseLoad", "store", true),
  event("fateAbort", "store", false),
  event("fateLand", "store", false),
  event("lostAcked", "store", false, false),
  event("wipe", "store", false, false),
  event("hide", "page", true),
  event("show", "page", true),
  event("pagehide", "page", true),
  event("crash", "page", false),
  event("freeze", "page", false),
  event("resume", "page", false),
  event("advance", "clock", true),
  event("lockRefused", "lock", true),
  event("lockLost", "lock", false),
  event("locksAbsent", "lock", true),
  event("serverHold", "server", false),
  event("serverRelease", "server", true),
  event("serverDrop", "server", true),
  event("serverLose", "server", true),
  event("serverLate", "server", true),
  event("serverNever", "server", false),
  event("serverDuplicate", "server", true),
  event("serverRefuse", "server", true),
  event("serverClose", "server", true),
  event("offline", "server", true),
  event("online", "server", true),
];
