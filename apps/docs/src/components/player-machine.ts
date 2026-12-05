import { actorRef, check, definition, GuardOutcome, machine, type Snapshot } from "flow-state";

export type PlayerEventName = "Play" | "Pause" | "Resume" | "Stop";

export type PlayerEdgeKind = "" | "play" | "pause" | "resume-inner" | "resume-history" | "stop";

export const Player = definition({
  id: "DocsCard/Player",
  states: ["OFF", { ON: ["PLAYING", "PAUSED"] }],
  events: { Play: {}, Pause: {}, Resume: {}, Stop: {} },
  memory: {},
});

export const PlayerMachine = machine(Player, ({ S }) => ({
  default: S.OFF,
  states: {
    OFF: {
      on: {
        Play: S.ON,
        Resume: S.ON.history,
      },
    },
    ON: {
      default: S.ON.PLAYING,
      on: {
        Stop: S.OFF,
      },
      states: {
        PLAYING: { on: { Pause: S.ON.PAUSED } },
        PAUSED: { on: { Resume: S.ON.PLAYING } },
      },
    },
  },
}));

export const playerRef = actorRef(PlayerMachine, "player");

export const playerEventObjectOf = (name: PlayerEventName) => {
  if (name === "Play") return Player.E.Play();

  if (name === "Pause") return Player.E.Pause();

  if (name === "Resume") return Player.E.Resume();

  return Player.E.Stop();
};

export const isPlayerEventAllowed = (
  snapshot: Snapshot<typeof Player, "outside">,
  name: PlayerEventName,
) => GuardOutcome.$is("Allowed")(check(snapshot, playerEventObjectOf(name)));
