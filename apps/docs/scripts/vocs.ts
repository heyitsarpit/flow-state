import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createBuilder, createServer } from "vite-plus";
import { resolveConfig } from "vocs/config";

const docsRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const configFile = resolve(docsRoot, "vite.config.ts");

const args = process.argv.slice(2);
const command = args[0] ?? "build";

const readOption = (name: string) => {
  const index = args.indexOf(name);

  if (index === -1) return undefined;

  return args[index + 1];
};

if (command === "dev") {
  const portArg = readOption("--port");
  const hostArg = readOption("--host");
  const port = portArg === undefined ? 5173 : Number(portArg);
  const host = hostArg === undefined ? "127.0.0.1" : hostArg;

  const server = await createServer({
    root: docsRoot,
    configFile,
    server: { port, host },
  });

  await server.listen();
  server.printUrls();
} else if (command === "build") {
  if (args.includes("--no-embeddings")) process.env["VOCS_SKIP_EMBEDDINGS"] = "true";

  const vocsConfig = await resolveConfig({ rootDir: docsRoot });
  const builder = await createBuilder({
    root: docsRoot,
    configFile,
    build: { outDir: vocsConfig.outDir },
  });

  await builder.buildApp();
} else {
  console.error(`Unknown vocs runner command: ${command}. Expected "dev" or "build".`);
  process.exit(1);
}
