import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { cli } from "../cli/run.ts";

// `flow check` over apps with lazy entries (Host R21, T13; LazyFeatures O5; CommandLine O5): every
// lazy entry is loaded and checked with the app, so unopened code hides no finding. Each test
// asserts the facts a line must carry, never the layout.

const project = (name: string) =>
  fileURLToPath(new URL(`../cli/projects/lazy-${name}`, import.meta.url));

const check = (name: string) => cli(["check", "--all", "--project-root", project(name)]);

describe("flow check loads every lazy entry (Host R21; LazyFeatures O5)", () => {
  it("Host R21: the step-15 apps, each with a lazy entry, check clean, and each lazy machine is named as checked", async () => {
    const checked = await check("clean");

    expect(checked.code).toBe(0);
    expect(checked.stderr).toBe("");

    for (const id of ["Workspace/Billing", "Wizard/Explainer", "Kanban/CardDetail"])
      expect(checked.stdout).toContain(id);
  });

  it("Host R21: a lazy entry whose import rejects reports EntryLoadFailed naming the entry and its cause, and fails the check", async () => {
    const checked = await check("load-fails");

    expect(checked.code).toBe(1);
    expect(
      /EntryLoadFailed[^\n]*Wizard\/Explainer|Wizard\/Explainer[^\n]*EntryLoadFailed/u.test(
        checked.stdout,
      ),
    ).toBe(true);
    expect(checked.stdout).toContain("chunk explainer.ts failed to load");
    expect(checked.stdout).toContain("chunk billing.ts failed to load");
  });

  it("Host R21: a loader that resolves to another machine reports EntryMismatch and fails the check, for the card panel and for billing", async () => {
    const checked = await check("wrong-machine");

    expect(
      /EntryMismatch[^\n]*Workspace\/Billing|Workspace\/Billing[^\n]*EntryMismatch/u.test(
        checked.stdout,
      ),
    ).toBe(true);

    expect(checked.code).toBe(1);
    expect(
      /EntryMismatch[^\n]*Kanban\/CardDetail|Kanban\/CardDetail[^\n]*EntryMismatch/u.test(
        checked.stdout,
      ),
    ).toBe(true);
  });

  it("Host R21: a contract id collision inside a never-opened feature is found as an eager one's would be", async () => {
    const checked = await check("collision");

    expect(checked.code).toBe(1);
    expect(checked.stdout).toContain("DuplicateContractId");
    expect(checked.stdout).toContain("Lazy/save");
  });
});

describe("flow check warns where a split defeats itself (Host R21; LazyFeatures O5)", () => {
  it("Host R21: eager wiring that names a lazy machine is a warning, and the check passes", async () => {
    const checked = await check("eager-split");

    expect(checked.code).toBe(0);
    expect(/Lazy\/Plan[^\n]*eager|eager[^\n]*Lazy\/Plan/iu.test(checked.stdout)).toBe(true);
  });

  it("Host R21: a loader that is not a literal import() is a warning, and the check passes", async () => {
    const checked = await check("not-import");

    expect(checked.code).toBe(0);
    expect(/Lazy\/Plan[^\n]*import\(\)|import\(\)[^\n]*Lazy\/Plan/u.test(checked.stdout)).toBe(
      true,
    );
  });
});
