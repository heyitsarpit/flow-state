/**
 * How long a test may take, from how long it took alone: its slowest run measured alone on a
 * 12-core machine, times `HEADROOM`, and never under vitest's own 5 s default.
 *
 * **When to use**
 *
 * Every test whose run is longer than the default names its limit here, so each limit has one
 * source and the measurement it came from beside it. Re-measure when a test's work changes.
 *
 * **Details**
 *
 * `HEADROOM` is 4: under `nub run faults` (copies times workers about the core count) a test
 * measured up to about twice its alone time, and a slower machine may take as long again. The
 * coverage run (`FLOW_COVERAGE=1`, set by `nub run test:coverage`) multiplies every limit by
 * `COVERAGE`, 2.5, from the slowest slowdown measured under `--coverage` (2.3x); no other run does.
 */
const HEADROOM = 4;

// oxlint-disable-next-line lint-bomb/no-direct-process-env -- the test runner's own switch, read once by test tooling, as vite.config.ts reads FLOW_STRESS
const COVERAGE = process.env["FLOW_COVERAGE"] === "1" ? 2.5 : 1;

const DEFAULT_MS = 5000;

/**
 * The limit of a test measured at `aloneMs` alone.
 */
export const limitFrom = (aloneMs: number) =>
  Math.ceil(Math.max(DEFAULT_MS, aloneMs * HEADROOM) * COVERAGE);

/**
 * Each long test's limit, by what it runs, measured alone at the revision that last changed it.
 */
export const LIMITS = {
  /** An IndexedDB open that never answers, watched to `storageSilent` (10 s) on the real clock: 10.3 s alone. */
  blockedOpenSilent: limitFrom(10_300),
  /** A default-tier reload sweep shard's test: slowest 6.9 s forked; the double reload at every position (FLOW_EVERY_RELOAD) 20.8 s. */
  reloadSweep: limitFrom(20_800),
  /** A stress reload sweep shard's test, each sweeping every fourth position: slowest 73.9 s forked (land shard 0; home/stress-many-rooms is most of it). */
  stressReloadSweep: limitFrom(73_900),
  /** Sixty-four rooms held by one vacation across a reload, each with its probes slot: 4.0 s alone. */
  manyRooms: limitFrom(4000),
  /** A fragment Story set's reload sweep, forked, a load Story at 24 positions: slowest 10.7 s (the checkout's, with 201 cart lines). */
  fragmentSweep: limitFrom(10_700),
  /** A cart of a thousand lines read whole through its context slots, its first 200 placed as line copies: 5.1 s alone. */
  largeCart: limitFrom(5100),
  /** Every stress Story's run rules in one test: 1.2 s (the rest run one test per Story). */
  runRules: limitFrom(1200),
  /** Every Story under another seed or world: 3.8 s. */
  otherWorld: limitFrom(3800),
  /** One fixture's pair sweep: the usual tier 4.1 s, every drive seed (stress) 5.5 s (shop-store's and auth-session's 1,000). */
  pairSweep: limitFrom(5500),
  /** The pair sweep's own tool tests over a peeking or first-only shop: 2.2 s. */
  pairSweepTool: limitFrom(2200),
  /** One fixture's sequences at the stress tier's depth, its own shard: the 10-minute proof cap. */
  sequenceCap: 600_000,
  /** An app mix test: 2.4 s; the mix's stress run 7.9 s. */
  mix: limitFrom(2400),
  mixStress: limitFrom(7900),
  /** A planted fault found and shrunk by the generator: 2.2 s. */
  shrink: limitFrom(2200),
  /** One generated seed: the usual profile 70 ms; the stress profile 5.2 s for the palette's 4,097-command lists, 480 ms for any other fixture (lanes). */
  usualSeed: 70,
  paletteStressSeed: 5200,
  stressSeed: 480,
  /** A value 100,000 deep saved, restored and reloaded: 13.7 s (the folder tree). */
  deepValue: limitFrom(13_700),
  /** An actor named by a folder tree past the call stack, saved and restored: 2.8 s. */
  deepName: limitFrom(2800),
  /** 300,000 commands saved as one record and reloaded: 10.6 s. */
  largeList: limitFrom(10_600),
  /** 4,200 cancels on a lane whose calls never answer: 5.3 s alone (each displaced Attempt's entry written once). */
  laneBound: limitFrom(5300),
  /** 1,300 owed rows saved and heard after a reload: 3.3 s alone (each lane's entry written once per move). */
  durability: limitFrom(3300),
  /** Every bench's proof: 21.1 s. */
  benchProofs: limitFrom(21_100),
  /** A bench run a bench-limit test starts: slowest 7.0 s (a hang and a spinner to their deadlines). */
  benchChild: limitFrom(7000),
  /** A bench module loaded in a nub process: slowest 0.58 s (a planted bench through a worker). */
  benchLoad: limitFrom(580),
  /** A bench-limit test: twice its child's limit, so a child stopped at its limit is still reported. */
  benchTest: 2 * limitFrom(7000),
  /** Memory and a selection 100,000 deep, alone and mixed: 1.8 s. */
  deepSelection: limitFrom(1800),
  /** A commit whose input is 100,000 deep, sent and saved: 0.5 s. */
  deepCommit: limitFrom(543),
  /** Every one-field corruption of one fixture's saved records: slowest 27.8 s alone (session). */
  corruptRecords: limitFrom(27_800),
  /** One part of three-step schedule sequences, at most 1,000, run once for the part: slowest 2.1 s alone. */
  scheduleSequences: limitFrom(2100),
  /** The generated runs of every sample and seed under the usual profile, drawn by one test: 8.6 s alone. */
  usualProfile: limitFrom(8600),
  /** The same under the stress profile: 56.3 s alone. */
  stressProfile: limitFrom(56_300),
  /** 5,000 badges under one wall, renamed and pinged: 4.0 s. */
  stressWall: limitFrom(4000),
  /** A serialize lane's 1,000 queued commits played three ways: 2.8 s alone. */
  deepQueue: limitFrom(2800),
  /** A cart clearing 200 live line copies past `max`, played three ways: 3.6 s alone. */
  manyCartLines: limitFrom(3600),
} as const;
