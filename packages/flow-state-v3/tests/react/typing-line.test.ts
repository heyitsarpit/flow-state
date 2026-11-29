import { Effect, Layer, Stream } from "effect";
import * as React from "react";
import { act } from "react";
import { describe, expect, it } from "vite-plus/test";
import { TypingLine } from "../../fixtures/chat/typing-line.tsx";
import { PresenceStreamApi } from "../../fixtures/chat/streams/adapters.ts";
import { PresenceMonitorMachine } from "../../fixtures/chat/streams/chat-streams.ts";
import { app, runtimeSetup } from "../../src/index.ts";
import { FlowProvider } from "../../src/react/index.ts";
import { pauseMs, renderInDom, waitUntil } from "./dom.ts";

// Chat's typing line under Strict Mode (React O3; Strict Mode): its effect runs twice, and the
// thread stays watched by one live session. It passes on the binding as built.

describe("chat's typing line under Strict Mode (React O3; Strict Mode)", () => {
  it("React O3; Strict Mode: the doubled effect leaves the general thread watched by one live session, the first never doubled, and the line shows who types", async () => {
    const opened: Array<string> = [];
    const closed: Array<string> = [];

    const services = Layer.succeed(
      PresenceStreamApi,
      PresenceStreamApi.of({
        watch: ({ thread }) =>
          Stream.unwrap(
            Effect.sync(() => {
              opened.push(thread);

              return Stream.concat(Stream.make({ typing: ["ada"] }), Stream.never).pipe(
                Stream.ensuring(Effect.sync(() => void closed.push(thread))),
              );
            }),
          ),
      }),
    );

    const runtime = runtimeSetup({
      app: app({ id: "chat", machines: { presenceMonitor: PresenceMonitorMachine } }),
      services,
    }).construct();

    await Effect.runPromise(runtime.ready());

    const view = await renderInDom(
      React.createElement(
        React.StrictMode,
        null,
        React.createElement(
          FlowProvider,
          { runtime },
          React.createElement(TypingLine, { thread: "general" }),
        ),
      ),
    );

    try {
      await waitUntil(() => opened.includes("general"));
      await act(async () => {
        await pauseMs(50);
      });

      expect(opened.filter((t) => t === "general")).toEqual(["general"]);
      expect(closed.filter((t) => t === "general")).toEqual([]);
      expect(view.container.querySelector("[data-typing]")?.getAttribute("data-typing")).toBe(
        "ada",
      );
    } finally {
      await view.unmount();
    }
  });
});
