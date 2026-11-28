import { Predicate } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { general, hub, random, threadOf } from "../../fixtures/chat/app.ts";
import { ChatMessages } from "../../fixtures/chat/domain/messages-domain.ts";
import { Messages } from "../../fixtures/chat/domain/messages-server.ts";
import { manyThreads, THREADS } from "../../fixtures/chat/stories/load.ts";
import {
  echoInPreview,
  firstReaderLeft,
  historyDown,
  noReaderLeft,
  oneReaderLeft,
  pendingRefreshed,
  pendingRejoined,
  releaseOverdue,
  postedMidRead,
  refreshAndLeave,
  sentWritesHistory,
  unsureThenPosted,
  twoThreads,
  unsentEcho,
  usual,
} from "../../fixtures/chat/stories/usual.ts";
import type { Cut } from "../../src/host/testing/index.ts";

// The chat app's reads, judged by what the messages server received (its call log) and what each
// actor shows. The thread's history is the messages domain's read alone (@plan.EntityDomains: a
// pending create is a memory draft the view shows apart from the answer; creates return the record
// and repair matching answers). Expected results are the entry table and slot cells of Operations'
// `algorithm`: equal contract and key share one request (R3); data younger than `staleTime` serves
// an ask with no request (R4, the "fresh" view); an entry's request runs while any hold remains and
// is released when the last leaves (Releases); a released call past the disposal bound is an issue
// for holders of its key (R8, I11); and EntityStore's `ResponseKindTable`: a send's success
// installs its record, which enters the history, whose newest page is asked again. The history's
// `staleTime` is 30 seconds; `general` starts with grace's m-1 and m-2.

// The newest page's requests for a thread: the page the thread and the sidebar both read.
const historyCalls = (cut: Cut, thread: string) =>
  cut.read(Messages.page).filter((c) => c.input.thread === thread && c.input.before === null);

const ids = (cut: Cut) => {
  const snapshot = cut.read(general);

  return snapshot === undefined
    ? []
    : (ChatMessages.history
        .get(snapshot, { thread: "general" })
        ?.pages.flat()
        .map((m) => m.id) ?? []);
};

const pending = (cut: Cut) => (cut.read(general)?.memory.pending ?? []).map((p) => p.clientId);

const codes = (cut: Cut) => (cut.read(hub)?.issues ?? []).map((i) => i.code);

describe("chat history: one entry per thread (Operations R3, R4, R5)", () => {
  it("Operations R3: the sidebar and the thread waiting on one thread's newest page share one request", async () => {
    const run = await usual.run();

    expect(historyCalls(run.checkpoints.joining, "general")).toHaveLength(1);
    expect(run.checkpoints.joined.read(general)?.state).toBe("READY");
    expect(run.checkpoints.joined.read(hub)?.memory.preview).toBe("standup at ten");
  });

  it("ResponseKindTable (a write's first sighting enters): a send answered installs its message, the newest page is asked again, and the message leaves pending", async () => {
    const run = await usual.run();

    expect(historyCalls(run.checkpoints.sent, "general")).toHaveLength(2);
    expect(ids(run.checkpoints.sent)).toEqual(["m-1", "m-2", "m-3"]);
    expect(pending(run.checkpoints.sent)).toEqual([]);
  });

  it("Operations R4, entry table (Ask Lookup, Idle, fresh): joining again ten seconds after the page landed is served from the entry, with no request", async () => {
    const run = await usual.run();

    expect(historyCalls(run.checkpoints["joined again"], "general")).toHaveLength(2);
    expect(ids(run.checkpoints["joined again"])).toEqual(["m-1", "m-2", "m-3"]);
  });

  it("Operations R4, entry table (Ask Lookup, Idle, not fresh): joining once the page is 40 seconds old reads it again", async () => {
    const run = await usual.run();

    expect(historyCalls(run.checkpoints.stale, "general")).toHaveLength(3);
    expect(ids(run.checkpoints.stale)).toEqual(["m-1", "m-2", "m-3"]);
  });

  it("Operations R3: two threads read at once are two requests, and the sidebar joins the one it opens", async () => {
    const run = await twoThreads.run();

    expect(historyCalls(run.checkpoints.reading, "general")).toHaveLength(1);
    expect(historyCalls(run.checkpoints.reading, "random")).toHaveLength(1);
    expect(run.checkpoints.read.read(hub)?.memory.preview).toBe("standup at ten");
    expect(run.checkpoints.read.read(random)?.state).toBe("READY");
  });

  it("Operations R3, T4.3, StepBoundary: two readers share one request; one closed, it runs on for the other, which hears it", async () => {
    const run = await oneReaderLeft.run();

    expect(historyCalls(run.checkpoints["one left"], "general")).toHaveLength(1);
    expect(historyCalls(run.checkpoints.answered, "general").map((c) => c.status)).toEqual([
      "answered",
    ]);
    expect(run.checkpoints.answered.read(hub)?.memory.preview).toBe("standup at ten");
  });

  it("Operations R3, T4.3, Occasions (a request belongs to its entry): the reader that started the request closed, it runs on for the other, which hears it", async () => {
    const run = await firstReaderLeft.run();

    expect(historyCalls(run.checkpoints.answered, "general").map((c) => c.status)).toEqual([
      "answered",
    ]);
    expect(run.checkpoints.answered.read(hub)?.memory.preview).toBe("standup at ten");
  });

  it("Operations R3, T4.3, entry table (Last hold left, Running): two readers share one request; the last gone, it is stopped", async () => {
    const run = await noReaderLeft.run();

    expect(historyCalls(run.checkpoints.released, "general").map((c) => c.status)).toEqual([
      "handled",
    ]);
  });

  it(`Operations R3 under load: ${String(THREADS)} threads, each read by its thread and the sidebar, make one request each`, async () => {
    const run = await manyThreads.run();

    expect(run.checkpoints.reading.read(Messages.page)).toHaveLength(THREADS);
    expect(
      Array.from({ length: THREADS }, (_, n) => run.checkpoints.read.read(threadOf(n))?.state),
    ).toEqual(Array.from({ length: THREADS }, () => "READY"));
  });
});

describe("a released history read (Operations R8, I11)", () => {
  it("Operations R8, I11, T4.5: a read told to stop that runs on shows no issue before the disposal bound, one after it for the holder of its key, and none once it ends", async () => {
    const run = await releaseOverdue.run();

    const { released, ended } = run.checkpoints;

    expect(
      [released, run.checkpoints["before bound"], run.checkpoints["past bound"], ended].map(codes),
    ).toEqual([[], [], ["ReleaseOverdue"], []]);
  });

  it("Operations Releases (evidence): each released call past the bound records ReleaseOverdue once, and Released once when it ends", async () => {
    const run = await releaseOverdue.run();

    const overdue = run.evidence.filter(
      (e) => Predicate.isTagged(e, "Issue") && e.code === "ReleaseOverdue",
    );

    const released = run.evidence.filter(
      (e) => Predicate.isTagged(e, "Lane") && e.kind === "Released",
    );

    // One call is released: the first read of general, left when the sidebar opened random.
    expect(overdue).toHaveLength(1);
    expect(released).toHaveLength(1);
  });
});

describe("invalidate, refetch and clear on the history (Operations entry table, T4.4)", () => {
  it("Operations T4.4 (Invalidate, Running behind; Settled behind): the thread hears the trailing read's answer, not the one asked before the post", async () => {
    const run = await postedMidRead.run();
    const { posted, joined } = run.checkpoints;

    expect(historyCalls(posted, "general")).toHaveLength(1);
    expect(historyCalls(joined, "general")).toHaveLength(2);
    expect(ids(joined)).toEqual(["m-1", "m-2", "m-lunch"]);
  });

  it("Entry table (Invalidate, Idle placed; Ask Lookup, Running current): a lost send asks nothing again (it claims no record); the post's invalidation asks once, and the sidebar joins that read, hearing the server's last message", async () => {
    const run = await unsureThenPosted.run();
    const { unsure, previewed } = run.checkpoints;

    expect(historyCalls(unsure, "general")).toHaveLength(1);
    expect(historyCalls(previewed, "general")).toHaveLength(2);
    expect(previewed.read(hub)?.memory.preview).toBe("are you there");
  });

  it("Operations, entry table (Ask Refetch, Idle; Clear, Idle): a refresh reads fresh data again, and leaving forgets it so the sidebar reads again", async () => {
    const run = await refreshAndLeave.run();
    const { refreshed, reopened } = run.checkpoints;

    expect(historyCalls(refreshed, "general")).toHaveLength(2);
    expect(ids(refreshed)).toEqual(["m-1", "m-2", "m-lunch"]);
    expect(historyCalls(reopened, "general")).toHaveLength(3);
    expect(reopened.read(hub)?.memory.preview).toBe("lunch?");
  });
});

describe("a read's Defect as an issue (Operations, Issue view: Entry)", () => {
  it("Operations, Issue view (Entry): a history read that dies is an issue on the thread's read, gone once a read lands", async () => {
    const run = await historyDown.run();
    const { died, read } = run.checkpoints;

    expect(
      (died.read(general)?.issues ?? []).map((i) => i.summary.endsWith("raised Defect")),
    ).toEqual([true]);
    expect(read.read(general)?.issues).toEqual([]);
    expect(ids(read)).toEqual(["m-1", "m-2"]);
  });

  it("Plan Operations O6 (resource tags): the thread's history row is Defect while its read has died, and Ready once a read lands", async () => {
    const run = await historyDown.run();

    const tag = (cut: Cut) => [
      ...(cut.read(general)?.operations.get("Chat:history")?.values() ?? []),
    ];

    expect(
      tag(run.checkpoints.died).map((row) => Predicate.hasProperty(row, "_tag") && row._tag),
    ).toEqual(["Defect"]);
    expect(
      tag(run.checkpoints.read).map((row) => Predicate.hasProperty(row, "_tag") && row._tag),
    ).toEqual(["Ready"]);
  });
});

describe("a send's success on the history (ResponseKindTable; entry table, Invalidate Running)", () => {
  it("ResponseKindTable (a write's first sighting enters); Plan EntityDomains (membership appears only when an answer's refetch holds its key): a send answered leaves pending at once and asks the newest page again; the message joins the history only once that page lands", async () => {
    const run = await sentWritesHistory.run();
    const { sent, landed } = run.checkpoints;

    expect(historyCalls(sent, "general").at(-1)?.status).toBe("held at request");
    expect(pending(sent)).toEqual([]);
    expect(ids(sent)).toEqual(["m-1", "m-2"]);
    expect(ids(landed)).toEqual(["m-1", "m-2", "m-3"]);
  });
});

describe("a pending send, shown apart from the history (@plan.EntityDomains, no optimistic inserts)", () => {
  it("Plan EntityDomains: a held send is pending in the thread; the fresh history serves the sidebar with no request and holds only the server's messages; once answered, the message joins the history and leaves pending", async () => {
    const run = await echoInPreview.run();
    const { previewed, sent } = run.checkpoints;

    expect(historyCalls(previewed, "general")).toHaveLength(1);
    expect(previewed.read(hub)?.memory.preview).toBe("standup at ten");
    expect(pending(previewed)).toEqual(["c-1"]);
    expect(ids(previewed)).toEqual(["m-1", "m-2"]);
    expect(pending(sent)).toEqual([]);
    expect(ids(sent)).toEqual(["m-1", "m-2", "m-3"]);
  });

  it("Plan EntityDomains: a send cancelled on the wire leaves nothing pending, and the sidebar previews the server's last message", async () => {
    const run = await unsentEcho.run();
    const { previewed } = run.checkpoints;

    expect(previewed.read(hub)?.memory.preview).toBe("standup at ten");
    expect(pending(previewed)).toEqual([]);
    expect(ids(previewed)).toEqual(["m-1", "m-2"]);
  });
});

describe("a draft retired by the answer holding its key (@plan.EntityDomains: membership appears when an answer holds its key)", () => {
  it("Story of the wrong ending, Plan EntityDomains: a lost send stays pending; after a leave and a rejoin the page holds its client id, so the draft is retired and the message shows once", async () => {
    const run = await pendingRejoined.run();

    expect(pending(run.checkpoints.unsure)).toEqual(["c-1"]);
    expect(pending(run.checkpoints.rejoined)).toEqual([]);
    expect(ids(run.checkpoints.rejoined)).toEqual(["m-1", "m-2", "m-3"]);
  });

  it("Plan EntityDomains: the same draft is retired before any rejoin once a refresh brings the page holding it", async () => {
    const run = await pendingRefreshed.run();

    expect(pending(run.checkpoints.refreshed)).toEqual([]);
    expect(ids(run.checkpoints.refreshed)).toEqual(["m-1", "m-2", "m-3"]);
  });
});
