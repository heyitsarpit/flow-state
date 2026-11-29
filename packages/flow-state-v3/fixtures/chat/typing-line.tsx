import { useEffect } from "react";
import { useActorByRef, useView } from "../../src/react/index.ts";
import { dmPresenceMonitor, PresenceMonitor } from "./streams/chat-streams.ts";

/**
 * Who is typing in the thread the page shows: the direct thread's presence monitor, pointed at
 * that thread from an effect when the page mounts or the thread changes.
 *
 * **When to use**
 *
 * Under a thread's messages, inside a FlowProvider whose app holds the presence monitor.
 *
 * **Details**
 *
 * Under Strict Mode the effect runs twice; the thread is watched by one live session.
 */
export function TypingLine({ thread }: { readonly thread: string }) {
  const monitor = useActorByRef(dmPresenceMonitor, {});
  const typing = useView(monitor, (s) => s.memory.typing);

  useEffect(() => monitor.send(PresenceMonitor.E.Watch({ thread })), [monitor, thread]);

  return (
    <p data-typing={typing.join(",")}>{typing.length > 0 ? `${typing.join(", ")} typing` : ""}</p>
  );
}
