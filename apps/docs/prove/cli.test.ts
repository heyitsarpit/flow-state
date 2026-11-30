// The command line page's commands (`nub run test`): each `// flow ...` line on the page names a
// command and flags the `flow` CLI itself lists in its `--help`, so a renamed command or flag
// fails here. Operands and flag values are not checked, and nothing is run but `--help`.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { examplesRoot } from "../scripts/pages.ts";

const PAGE = "09-inspect/02-command-line.ts";
const bin = join(
  examplesRoot,
  "..",
  "..",
  "..",
  "packages",
  "flow-state-v3",
  "src",
  "host",
  "cli",
  "bin.ts",
);

const helpOf = (path: ReadonlyArray<string>) => {
  const ran = spawnSync("bun", [bin, ...path, "--help"], { encoding: "utf8", timeout: 30_000 });

  if (ran.status !== 0) throw new Error(`flow ${path.join(" ")} --help failed: ${ran.stderr}`);

  const lines = ran.stdout.split("\n");
  const from = lines.findIndex((line) => line.startsWith("subcommands"));
  const rows = (start: number) => {
    const after = lines.slice(start + 1);
    const blank = after.findIndex((line) => line.trim() === "");

    return blank < 0 ? after : after.slice(0, blank);
  };
  const subcommands =
    from < 0
      ? []
      : rows(from)
          .map((line) => /^\s+[│╰]─?\s*(\w[\w-]*)\s{2,}/u.exec(line)?.[1])
          .filter((name): name is string => name !== undefined);
  const flags = new Map(
    lines.flatMap((line) => {
      const found = /[│╰]─?\s*--([\w-]+)( <[^>]+>)?/u.exec(line);

      return found?.[1] === undefined ? [] : [[found[1], found[2] !== undefined] as const];
    }),
  );

  return { subcommands, flags };
};

const helps = new Map<string, ReturnType<typeof helpOf>>();
const cached = (path: ReadonlyArray<string>) => {
  const key = path.join(" ");
  const held = helps.get(key) ?? helpOf(path);

  helps.set(key, held);

  return held;
};

const commands = readFileSync(join(examplesRoot, PAGE), "utf8")
  .split("\n")
  .filter((line) => line.startsWith("// flow "))
  .map((line) => line.slice("// flow ".length).split(/\s+/u));

describe("the command line page", () => {
  it("lists commands", () => {
    expect(commands.length).toBeGreaterThan(0);
  });

  it("uses every top-level command the CLI has", () => {
    const top = cached([]).subcommands;

    expect(top.length).toBeGreaterThan(0);
    expect(top.filter((name) => !commands.some(([first]) => first === name))).toEqual([]);
  });

  for (const words of commands)
    it(`flow ${words.join(" ")} is a command and flags the CLI lists`, () => {
      const path: Array<string> = [];

      while (cached(path).subcommands.includes(words[path.length] ?? ""))
        path.push(words[path.length] ?? "");

      expect(path.length).toBeGreaterThan(0);

      const { flags } = cached(path);
      const rest = words.slice(path.length);
      const unknown: Array<string> = [];

      for (let at = 0; at < rest.length; at += 1) {
        const word = rest[at] ?? "";

        if (!word.startsWith("--")) continue;

        const takes = flags.get(word.slice(2));

        if (takes === undefined) unknown.push(word);
        else if (takes) at += 1;
      }

      expect(unknown).toEqual([]);
    });
});
