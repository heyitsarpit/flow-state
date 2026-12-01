import { actorRef, check, definition, GuardOutcome, machine, type Snapshot } from "flow-state";
import type { CodeLine } from "./diagram-kit";

export type PlayerEventName = "Play" | "Pause" | "Resume" | "Stop";

export type PlayerEdgeKind = "" | "play" | "pause" | "resume-inner" | "resume-history" | "stop";

export const Player = definition({
  id: "DocsDemo/Player",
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

export const PLAYER_EVENTS: ReadonlyArray<PlayerEventName> = ["Play", "Pause", "Resume", "Stop"];

export const PLAYER_DEMO_SCRIPT: ReadonlyArray<PlayerEventName> = [
  "Play",
  "Pause",
  "Stop",
  "Resume",
];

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

export const playerEdgeFor = (prevState: string, event: PlayerEventName) => {
  if (event === "Stop" && prevState !== "OFF") return "stop" as const;

  if (prevState === "OFF" && event === "Play") return "play" as const;

  if (prevState === "OFF" && event === "Resume") return "resume-history" as const;

  if (prevState === "ON.PLAYING" && event === "Pause") return "pause" as const;

  if (prevState === "ON.PAUSED" && event === "Resume") return "resume-inner" as const;

  return "" as const;
};

export const PLAYER_CODE: ReadonlyArray<CodeLine> = [
  { id: "head", code: "const PlayerMachine = machine(Player, ({ S }) => ({" },
  { id: "off", code: "  OFF: { on: {" },
  { id: "play", code: "    Play: S.ON,", tone: "mark", note: "enters default child ON.PLAYING" },
  {
    id: "resume-history",
    code: "    Resume: S.ON.history,",
    tone: "ok",
    note: "jumps straight to remembered child",
  },
  { id: "on", code: "  ON: { default: S.ON.PLAYING," },
  {
    id: "stop",
    code: "    on: { Stop: S.OFF },",
    tone: "warn",
    note: "remembers active child in (H)",
  },
  {
    id: "pause",
    code: "    PLAYING: { on: { Pause: S.ON.PAUSED } },",
    tone: "mark",
    note: "pauses playback",
  },
  {
    id: "resume-inner",
    code: "    PAUSED: { on: { Resume: S.ON.PLAYING } },",
    tone: "ok",
    note: "resumes directly inside ON",
  },
];

export const playerTransitionOutcome = (
  prevState: string,
  name: PlayerEventName,
  historyTarget: "ON.PLAYING" | "ON.PAUSED",
) => {
  if (prevState === "OFF" && name === "Play") {
    return { history: "ON.PLAYING" as const, note: "Play → ON.PLAYING (default child of ON)" };
  }

  if (prevState === "OFF" && name === "Resume") {
    return { history: historyTarget, note: `Resume → S.ON.history → ${historyTarget}` };
  }

  if (prevState === "ON.PLAYING" && name === "Pause") {
    return { history: "ON.PAUSED" as const, note: "Pause → ON.PAUSED" };
  }

  if (prevState === "ON.PAUSED" && name === "Resume") {
    return { history: "ON.PLAYING" as const, note: "Resume → ON.PLAYING" };
  }

  return {
    history: historyTarget,
    note: `Stop → OFF (ON.history remembers ${historyTarget.replace("ON.", "")})`,
  };
};
