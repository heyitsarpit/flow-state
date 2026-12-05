import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

// The bin's runner (CommandLine O3): an interrupted command reports only after its cleanup ran,
// and exits 130 on SIGINT and 143 on SIGTERM.

const hang = fileURLToPath(new URL("./projects/signals/hang.ts", import.meta.url));

const signalled = (signal: "SIGINT" | "SIGTERM") =>
  new Promise<{ readonly code: number; readonly stdout: string }>((resolve) => {
    const child = spawn(process.execPath, ["--experimental-strip-types", hang], {
      stdio: ["ignore", "pipe", "ignore"],
    });

    let stdout = "";

    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();

      if (stdout.includes("ready\n") && !stdout.includes("cleaned")) child.kill(signal);
    });

    // A process a signal killed before the runner was ready has no code: -1 says so.
    child.on("exit", (code) => resolve({ code: code ?? -1, stdout }));
  });

describe("an interrupted command (CommandLine O3)", () => {
  it("CommandLine O3: SIGINT exits 130 and SIGTERM 143, each after the program's cleanup ran", async () => {
    const [interrupted, terminated] = await Promise.all([
      signalled("SIGINT"),
      signalled("SIGTERM"),
    ]);

    expect([interrupted, terminated]).toEqual([
      { code: 130, stdout: "ready\ncleaned\n" },
      { code: 143, stdout: "ready\ncleaned\n" },
    ]);
  }, 20_000);
});
