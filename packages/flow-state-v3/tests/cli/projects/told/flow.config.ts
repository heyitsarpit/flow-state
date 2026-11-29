import { defineConfig } from "../../../../src/host/testing/index.ts";
import { paletteTold } from "../../../../fixtures/command-palette/told-app.ts";

// The palette app grown with its command menu, a local actor the fixture manifest leaves out:
// the one fixture machine that reacts to its props.
const config = defineConfig({ apps: [{ app: paletteTold, stories: [] }] });

export default config;
