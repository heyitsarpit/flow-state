import { Option } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { RoomPicker } from "../../fixtures/home/machines/room-picker.ts";
import { hallPanel, pickAndClear, pickGarbled } from "../../fixtures/home/stories/room-picker.ts";

// SelectedNoKey (Operations R18; Streams R5): a stream placement's select that names no key
// releases what was placed and shows one issue while it names none; a keyed run shows none.

describe("SelectedNoKey (Operations R18)", () => {
  it("Operations R18: a select giving undefined shows one SelectedNoKey issue and releases the session; once keyed, none", async () => {
    const run = await pickAndClear.run();

    const codes = (name: "unpicked" | "picked" | "cleared") =>
      run.checkpoints[name].read(hallPanel)?.issues.map((i) => i.code) ?? [];

    const row = (name: "picked" | "cleared") =>
      Option.flatMap(Option.fromUndefinedOr(run.checkpoints[name].read(hallPanel)), (s) =>
        RoomPicker.O.live.get(s.operations, { room: "kitchen" }),
      );

    expect(codes("picked")).toEqual([]);
    expect(run.checkpoints.picked.read(hallPanel)?.memory.celsius).toBe(21);
    expect(Option.isSome(row("picked"))).toBe(true);
    expect(codes("unpicked")).toEqual(["SelectedNoKey"]);
    expect(codes("cleared")).toEqual(["SelectedNoKey"]);
    expect(Option.isNone(row("cleared"))).toBe(true);
  });

  it("Streams R5 (UserClosure): a select that throws keeps the placed session and shows UserClosure, not SelectedNoKey", async () => {
    const run = await pickGarbled.run();
    const garbled = run.checkpoints.garbled.read(hallPanel);

    const row = Option.flatMap(Option.fromUndefinedOr(garbled), (s) =>
      RoomPicker.O.live.get(s.operations, { room: "kitchen" }),
    );

    expect(garbled?.memory.celsius).toBe(21);
    expect(garbled?.issues.map((i) => i.code)).toEqual(["UserClosure"]);
    expect(Option.isSome(row)).toBe(true);
  });
});
