// Runs in the packed consumer (prove/packed.ts copies it, prove.ts, pages.ts and the examples into it): proves every example page against the installed package.
import { resolve } from "node:path";
import { pagesOf } from "../scripts/pages.ts";
import { prove } from "./prove.ts";

const failures: Array<string> = [];

for (const page of pagesOf(resolve("examples")))
  try {
    const exported = (await import(resolve("examples", page.file))) as Record<string, unknown>;

    console.log(`docs packed: ${page.file}: ${(await prove(page.file, exported)).length} run`);
  } catch (error) {
    failures.push(page.file);
    console.error(`docs packed: FAIL ${String(error)}`);
  }

process.exit(failures.length === 0 ? 0 : 1);
