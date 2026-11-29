// @vitest-environment happy-dom -- Base UI reads the DOM globals when it loads
/* oxlint-disable flow-state/no-host-apis -- happy-dom builds the elements and events a gesture carries */
import { Effect, Option, Schema } from "effect";
import { Window } from "happy-dom";
import { describe, expect, it } from "vite-plus/test";
import { mailSearch, rowMenu } from "../../fixtures/session/mail-app.ts";
import { MailSearch, MailSearchMachine } from "../../fixtures/session/machines/mail-search.ts";
import { RowMenu } from "../../fixtures/session/machines/row-menu.ts";
import { mailArchive } from "../../fixtures/session/stories/mail.ts";
import { runRules } from "../../fixtures/rules.ts";
import { type Evidence, onEvidence } from "../../src/host/internals.ts";
import { trace } from "../../src/host/inspect.ts";
import { Story } from "../../src/host/testing/index.ts";
import {
  app,
  definition,
  Flow,
  FlowError,
  machine,
  runtimeSetup,
  actorRef as ref,
} from "../../src/index.ts";
import { loose } from "../../src/test/loose.ts";
import { frameWhere } from "./harness.tsx";
import { handle } from "../../src/react/index.ts";
import { surfaceOf } from "../../src/index.ts";
import { type Fired, frameSurface, observe } from "../../src/host/testing/index.ts";

// What a payload may hold and what a send leaves behind (Presentation R1, R5; I6, I7; V9's wrong
// ending).

const win = new Window({ url: "https://flow.example/" });

const gesture = (currentTarget: unknown) =>
  loose({ currentTarget, nativeEvent: new win.MouseEvent("click"), type: "click" });

const ready = async (runtime: { readonly ready: () => Effect.Effect<void, FlowError> }) =>
  // oxlint-disable-next-line lint-bomb/no-effect-runner-in-domain -- the test readies its Runtime at its own boundary
  await Effect.runPromise(runtime.ready());

describe("Presentation payloads", () => {
  it("Presentation R5, V9: an event field marked private is redacted from exported evidence (wrong ending: the passcode in the exported trace)", async () => {
    const Lock = definition(
      loose({
        id: "Payloads/Lock",
        states: ["LOCKED", "OPEN"],
        events: { Unlock: { passcode: Flow.private(loose(Schema.String)), door: Schema.String } },
      }),
    );

    const LockMachine = machine(
      Lock,
      loose(() => ({
        default: "LOCKED",
        states: { LOCKED: { on: { Unlock: { target: "OPEN" } } }, OPEN: {} },
      })),
    );

    const lock = ref(LockMachine, "main");
    const unlock: (payload: { readonly passcode: string; readonly door: string }) => never = loose(
      Lock.E["Unlock"],
    );

    const run = await Story.app(
      runtimeSetup({ app: app({ id: "payloads", machines: { lock: LockMachine } }) }),
      {
        id: "payloads/unlock",
        fixtures: [],
        runRules,
      },
    )
      .ensure(lock)
      .send(lock, unlock({ passcode: "hunter2", door: "front-door" }))
      .checkpoint("open")
      .run();

    const text = new TextDecoder().decode(trace.export(run.trace));

    expect(text).toContain("Unlock");
    expect(text).toContain("front-door");
    expect(text).not.toContain("hunter2");
  });

  it("Presentation R5, I6: a payload holding a DOM node is refused at run time and never delivered (wrong ending: an element in a payload)", async () => {
    const Picker = definition({
      id: "Payloads/Picker",
      states: ["READY"],
      events: { Picked: { value: Schema.Unknown } },
      memory: { picks: Flow.initial(Schema.Number, 0) },
    });

    const PickerMachine = machine(Picker, ({ S }) => ({
      default: S.READY,
      on: { Picked: { updateMemory: ({ memory }) => ({ picks: memory.picks + 1 }) } },
    }));

    const runtime = runtimeSetup({
      app: app({ id: "payloads", machines: { picker: PickerMachine } }),
    }).construct();

    await ready(runtime);
    const surface = surfaceOf(runtime);
    const picker = surface.ensure(ref(PickerMachine, "main")).actor;

    const spread = handle(picker, {
      onClick: Picker.E.Picked.from((e) => ({ value: e.currentTarget })),
    });

    const button = win.document.createElement("button");

    expect(() => spread.onClick?.(gesture(button))).toThrow(FlowError);
    expect(Option.getOrThrow(picker.getSnapshot()).memory.picks).toBe(0);
    spread.onClick?.(gesture("a value"));
    expect(Option.getOrThrow(picker.getSnapshot()).memory.picks).toBe(1);
  });

  it("Presentation R1: a builder that throws runs the user's handler first, sends nothing and rethrows (wrong ending: a send, or the error swallowed)", async () => {
    const run = await mailArchive.run();
    const surface = frameSurface(frameWhere(run, (f) => f.read(rowMenu)?.state === "CLOSED"));
    const fired: Array<Fired> = [];
    observe(surface).subscribe((r) => {
      if ("origin" in r) fired.push(r);
    });
    const ran: Array<string> = [];

    const spread = handle(
      surface.ensure(rowMenu).actor,
      {
        onClick: RowMenu.E.Open.from(() => {
          throw new Error("broken builder");
        }),
      },
      { onClick: () => void ran.push("user") },
    );

    expect(() => spread.onClick?.(gesture(win.document.createElement("button")))).toThrow(
      "broken builder",
    );
    expect(ran).toEqual(["user"]);
    expect(fired).toEqual([]);
  });

  it("Presentation I7: a send through handle, with origin recorded, leaves the same evidence as Actor.send (wrong ending: origin in the turn's input)", async () => {
    const recordsOf = (evidence: ReadonlyArray<Evidence>) =>
      evidence.map((e) => ({ tag: e._tag, event: "event" in e ? e.event : null }));

    const seen: Array<Array<Evidence>> = [];

    for (const through of ["send", "handle"] as const) {
      const runtime = runtimeSetup({
        app: app({ id: "workspace", machines: { mailSearch: MailSearchMachine } }),
      }).construct();

      const evidence: Array<Evidence> = [];
      const heard = onEvidence(runtime, (e) => void evidence.push(e));
      await ready(runtime);
      const surface = surfaceOf(runtime);
      observe(surface).subscribe(() => undefined);
      const search = surface.ensure(mailSearch).actor;

      if (through === "send") search.send(MailSearch.E.QueryChanged({ query: "x" }));
      else {
        const input = win.document.createElement("input");
        input.value = "x";
        handle(search, {
          onChange: MailSearch.E.QueryChanged.from((e) => ({ query: e.currentTarget.value })),
        }).onChange?.(gesture(input));
      }

      heard.dispose();
      seen.push(evidence);
    }

    expect(recordsOf(seen[0] ?? []).length).toBeGreaterThan(0);
    expect(recordsOf(seen[1] ?? [])).toEqual(recordsOf(seen[0] ?? []));
  });
});
