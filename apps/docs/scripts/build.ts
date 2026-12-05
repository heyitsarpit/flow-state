// `nub run docs:build`: fails when a generated file is stale, then writes the Vocs Markdown pages
// from examples/ and generated/ so `vocs build` renders the site to dist/.
// Each Mermaid diagram is drawn with `pele` while the pages compile, so a bad one fails the build.
import { stale } from "./generate.ts";
import { siteFiles, writeSite } from "./site.ts";

const behind = stale();

if (behind.length > 0) {
  console.error(
    `docs: generated files are stale: ${behind.join(", ")}. Run \`nub run docs:generate\`.`,
  );
  process.exit(1);
}

const count = siteFiles().size;
const out = writeSite();

console.log(`docs: wrote ${count} Vocs pages to ${out}`);
