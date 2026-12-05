import { Result } from "effect";
import { PeleError, render as peleRender } from "pele";
import { describe, expect, it } from "vite-plus/test";
import type { Model } from "../inspect-model.ts";
import { stateDiagram } from "./graph-mermaid.ts";

describe("graph-mermaid compound-state subroutines", () => {
  it("declares subroutines attached to compound states and omits self-crossing root edges", () => {
    const model: Model["machines"][number] = {
      id: "Mermaid/CompoundSub",
      persisted: false,
      memory: [],
      props: [],
      initial: "IDLE",
      events: [],
      emits: [],
      states: [
        { path: "IDLE", parent: null, default: null, terminal: false, markers: [] },
        { path: "WORK", parent: null, default: "WORK.A", terminal: false, markers: [] },
        { path: "WORK.A", parent: "WORK", default: null, terminal: false, markers: [] },
        { path: "WORK.B", parent: "WORK", default: null, terminal: false, markers: [] },
      ],
      transitions: [
        {
          from: "IDLE",
          event: "Begin",
          place: "states.IDLE.on.Begin",
          target: "WORK",
          history: false,
          guards: [],
          actions: [],
          updatesMemory: false,
          raises: [],
          sends: 0,
          emits: [],
          copies: [],
          markers: [],
        },
        {
          from: "",
          event: "JumpA",
          place: "on.JumpA",
          target: "WORK.A",
          history: false,
          guards: [],
          actions: [],
          updatesMemory: false,
          raises: [],
          sends: 0,
          emits: [],
          copies: [],
          markers: [],
        },
      ],
      schedules: [],
      placements: [],
      outcomes: [],
      contextReads: [],
      propReactions: [],
      fragments: [
        {
          name: "sub",
          id: "Mermaid/InnerSub",
          at: "WORK",
          kind: "subroutine",
          each: null,
          exits: [],
          callbacks: [],
          guards: [],
          emits: [],
          operations: [],
        },
      ],
      rules: { invariants: [], turns: [], terminals: [] },
    };

    const diagram = stateDiagram(model).join("\n");

    expect(diagram).toContain('state "Mermaid/InnerSub"');
    expect(diagram).not.toContain("WORK --> WORK_A");

    const outcome = Result.try({
      try: () => peleRender(diagram).svg,
      catch: (error) =>
        error instanceof PeleError ? `${error.code}: ${error.message}` : String(error),
    });

    expect(Result.getOrElse(outcome, (msg) => msg).includes("<svg")).toBe(true);
  });
});
