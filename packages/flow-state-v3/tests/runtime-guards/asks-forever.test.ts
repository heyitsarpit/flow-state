import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { entriesOf } from "../cli/output.ts";
import { cli } from "../cli/run.ts";

// AsksForever (Operations R18, I32): `flow check` warns of a handler of an operation's ending whose
// every path asks that operation again, one of them unguarded. Expected results: the eager form's
// decline handler warns once; the patient form, which gives up after its tries, and the account,
// which resends on the user's word, do not; a warning never fails the check. A failure tag that
// spells a Flow reason (`Restored`) is the author's own: no ReservedReason (Operations R17).

const project = fileURLToPath(new URL("./projects/asks-forever", import.meta.url));

const checked = () => cli(["check", "--all", "--project-root", project]);

describe("a handler that asks forever (Operations R18, I32)", () => {
  it("Operations R18, I32: the eager form's decline handler warns AsksForever once, and the check exits 0", async () => {
    const out = await checked();

    const lines = entriesOf(out.stdout).filter(
      (line) => line.includes("AsksForever") && line.includes("Bank/EagerTransfers"),
    );

    expect(out.code).toBe(0);
    expect(lines).toHaveLength(1);
  });

  it("Operations R18 (must not): the patient form's guarded give-up and the account's resend on the user's word are not flagged", async () => {
    const lines = entriesOf((await checked()).stdout).filter((line) =>
      line.includes("AsksForever"),
    );

    expect(lines.filter((line) => line.includes("Bank/PatientTransfers"))).toEqual([]);
    expect(lines.filter((line) => line.includes("Bank/Transfers"))).toEqual([]);
  });

  it("Operations R17 (must not): a failure tag named Restored is the author's own, and nothing reports ReservedReason", async () => {
    const out = await checked();

    expect(out.code).toBe(0);
    expect(`${out.stdout}${out.stderr}`).not.toContain("ReservedReason");
  });
});

describe("one warning per handler (Operations R18, I32)", () => {
  it("Operations R18: a handler asking two operations forever, both of whose failures it handles, warns once", async () => {
    const lines = entriesOf((await checked()).stdout).filter(
      (line) => line.startsWith("! warn AsksForever ") && line.includes("AsksForever/Twice"),
    );

    expect(lines).toHaveLength(1);
  });
});
