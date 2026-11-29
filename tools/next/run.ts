// Runs the host proofs (@spec.Hydration R19): the library packed as published, installed into
// each host under packages/flow-state-v3/hosts/ beside its own pinned, locked dependencies, built
// for production, started on a free port, and checked in headless Chrome over the DevTools
// protocol. Nothing else is installed; the network is needed only while a host has no
// node_modules. Each host page reports whether hydration kept the server's elements and every
// error React logged or reported (hosts/shared/report.js).
//
// `--plant hold-dropped` (no boundary holds what its payload inserted) and `--plant apply-late`
// (the payload applied in a passive effect) patch the packed react route before the build; the
// run must then fail on every host. The run is capped at 10 minutes and ends only the processes
// it started, each by its process group.
//
//   node tools/next/run.ts [--only next|next-pages|react-stream] [--plant hold-dropped|apply-late]
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const CAP_MS = 10 * 60 * 1000;
const HOLD_MS = 1500;

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const pkg = join(root, "packages", "flow-state-v3");
const hosts = join(pkg, "hosts");
const HOSTS = ["next", "next-pages", "react-stream"] as const;
type Host = (typeof HOSTS)[number];

const args = process.argv.slice(2);
const flag = (name: string) => (args.includes(name) ? (args[args.indexOf(name) + 1] ?? "") : "");
const only = flag("--only");
const plant = flag("--plant");
const chosen = HOSTS.filter((host) => only === "" || host === only);

// Each plant's anchor in the packed react route and what replaces it; each anchor is found once.
const PLANTS: Record<string, readonly [RegExp, string]> = {
  "hold-dropped": [/onSome: hydration\.hold/u, "onSome: () => () => void 0"],
  "apply-late": [/(setRefused\] = useState\(Option\.none\(\)\);\s*)useLayoutEffect\(/u, "$1useEffect("],
};

if (only !== "" && chosen.length === 0) throw new Error(`no host ${only}`);
if (plant !== "" && PLANTS[plant] === undefined) throw new Error(`no plant ${plant}`);

const children = new Set<ChildProcess>();

// Ends a process this run started and everything in its group.
const end = (child: ChildProcess) => {
  children.delete(child);
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    // Its group already left.
  }
};

const endAll = () => {
  for (const child of [...children]) end(child);
};

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
  process.on(signal, () => {
    endAll();
    process.exit(130);
  });

const cap = setTimeout(() => {
  console.error(`host proofs: over the ${CAP_MS / 60000} minute cap`);
  endAll();
  process.exit(1);
}, CAP_MS);

const run = (what: string, command: string, argv: ReadonlyArray<string>, cwd: string) => {
  const ran = spawnSync(command, argv, {
    cwd,
    encoding: "utf8",
    timeout: 5 * 60 * 1000,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
  });

  if (ran.status !== 0) {
    console.error(ran.stdout.slice(-4000));
    console.error(ran.stderr.slice(-4000));
    throw new Error(`${what} failed (${ran.status ?? ran.signal})`);
  }
};

const started = (command: string, argv: ReadonlyArray<string>, cwd: string) => {
  const child = spawn(command, argv, {
    cwd,
    detached: true,
    stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", NODE_ENV: "production" },
  });
  const errors: Array<string> = [];

  child.stderr?.on("data", (data) => errors.push(String(data)));
  children.add(child);

  return { child, errors };
};

const freePort = () =>
  new Promise<number>((done, fail) => {
    const server = createServer();
    server.on("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => done(typeof address === "object" && address !== null ? address.port : 0));
    });
  });

const answering = async (url: string, ms: number) => {
  for (let waited = 0; waited < ms; waited += 200) {
    if (await fetch(url).then((r) => r.ok, () => false)) return;
    await wait(200);
  }
  throw new Error(`${url} never answered`);
};

// The library packed as published, once per run.
const packed = () => {
  run("library build", "nub", ["run", "--filter", "flow-state-v3", "build"], root);
  const into = mkdtempSync(join(tmpdir(), "flow-hosts-"));
  run("pack", "nub", ["pack", "--ignore-scripts", "--pack-destination", into], pkg);
  const tarball = readdirSync(into).find((file) => file.endsWith(".tgz"));
  if (tarball === undefined) throw new Error("the pack wrote no tarball");

  return join(into, tarball);
};

// A host's dependencies from its lockfile, the shared app copied in, the packed library unpacked
// over its install, the plant applied, and its production build.
const prepare = async (host: Host, tarball: string) => {
  const dir = join(hosts, host);
  rmSync(join(dir, "shared"), { recursive: true, force: true });
  cpSync(join(hosts, "shared"), join(dir, "shared"), { recursive: true });

  if (!existsSync(join(dir, "node_modules", ".package-lock.json")))
    run(`${host} install`, "npm", ["ci", "--no-audit", "--no-fund"], dir);

  const installed = join(dir, "node_modules", "flow-state-v3");
  rmSync(installed, { recursive: true, force: true });
  mkdirSync(installed, { recursive: true });
  run(`${host} unpack`, "tar", ["-xzf", tarball, "-C", installed, "--strip-components=1"], dir);

  if (plant !== "") {
    const route = join(installed, "dist", "react", "index.mjs");
    const [anchor, replacement] = PLANTS[plant] ?? [/$^/u, ""];
    const text = readFileSync(route, "utf8");
    const found = text.match(new RegExp(anchor.source, "gu"))?.length ?? 0;
    // A plant that did not apply is no proof: it exits 2, never as a caught fault's 1.
    if (found !== 1) {
      console.error(`host proofs: plant ${plant}: its anchor is in the packed route ${found} times`);
      endAll();
      process.exit(2);
    }
    writeFileSync(route, text.replace(anchor, replacement));
    console.log(`host proofs: ${host}: planted ${plant}`);
  }

  if (host === "react-stream") {
    const vite = await import("vite");
    await vite.build({
      configFile: false,
      root: dir,
      logLevel: "error",
      build: {
        outDir: "dist",
        emptyOutDir: true,
        rollupOptions: { input: join(dir, "client.js"), output: { entryFileNames: "client.js", format: "es" } },
      },
    });
  } else {
    rmSync(join(dir, ".next"), { recursive: true, force: true });
    run(`${host} build`, join(dir, "node_modules", ".bin", "next"), ["build"], dir);
  }
};

const serve = async (host: Host) => {
  const dir = join(hosts, host);
  const port = await freePort();
  const server =
    host === "react-stream"
      ? started(process.execPath, ["server.js", String(port)], dir)
      : started(join(dir, "node_modules", ".bin", "next"), ["start", "-p", String(port), "-H", "127.0.0.1"], dir);
  const origin = `http://127.0.0.1:${port}`;
  await answering(origin, 60_000);

  return { origin, server };
};

type Tab = {
  readonly go: (url: string) => Promise<void>;
  readonly reload: () => Promise<void>;
  readonly run: (expression: string) => Promise<unknown>;
  readonly close: () => Promise<void>;
};

// Headless Chrome with a throwaway profile, driven through the DevTools protocol.
const chrome = async () => {
  const profile = mkdtempSync(join(tmpdir(), "flow-hosts-chrome-"));
  const browser = started(
    CHROME,
    ["--headless=new", `--user-data-dir=${profile}`, "--remote-debugging-port=0", "--no-first-run", "about:blank"],
    root,
  );
  const portFile = join(profile, "DevToolsActivePort");
  for (let n = 0; n < 100 && !existsSync(portFile); n++) await wait(100);
  const port = readFileSync(portFile, "utf8").split("\n")[0];
  const version = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()) as {
    webSocketDebuggerUrl: string;
  };
  const socket = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((done, fail) => {
    socket.addEventListener("open", done, { once: true });
    socket.addEventListener("error", fail, { once: true });
  });
  const waiting = new Map<number, (message: { result?: unknown; error?: { message: string } }) => void>();
  let next = 0;

  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data)) as { id?: number; result?: unknown; error?: { message: string } };
    if (message.id !== undefined) waiting.get(message.id)?.(message);
  });

  const send = async <A>(method: string, params: Record<string, unknown> = {}, sessionId?: string) => {
    const id = ++next;
    const answer = await new Promise<{ result?: unknown; error?: { message: string } }>((done) => {
      waiting.set(id, done);
      socket.send(JSON.stringify({ id, method, params, ...(sessionId === undefined ? {} : { sessionId }) }));
    });
    waiting.delete(id);
    if (answer.error !== undefined) throw new Error(`${method}: ${answer.error.message}`);

    return answer.result as A;
  };

  const tab = async (): Promise<Tab> => {
    const { targetId } = await send<{ targetId: string }>("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
    const evaluate = async (expression: string) => {
      const { result, exceptionDetails } = await send<{
        result: { value?: unknown };
        exceptionDetails?: { text: string };
      }>("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId);
      if (exceptionDetails !== undefined) throw new Error(`${expression}: ${exceptionDetails.text}`);

      return result.value;
    };
    const loaded = async () => {
      await wait(200);
      for (let n = 0; n < 150; n++) {
        if ((await evaluate("document.readyState").catch(() => "")) === "complete") return;
        await wait(100);
      }
    };

    return {
      go: async (url) => {
        await send("Page.navigate", { url }, sessionId);
        await loaded();
      },
      reload: async () => {
        await send("Page.reload", {}, sessionId);
        await loaded();
      },
      run: evaluate,
      close: async () => {
        await send("Target.closeTarget", { targetId });
      },
    };
  };

  return {
    tab,
    close: async () => {
      socket.close();
      end(browser.child);
      for (let n = 0; n < 50 && browser.child.exitCode === null && browser.child.signalCode === null; n++)
        await wait(100);
      rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
  };
};

type Report = { readonly kept: Readonly<Record<string, boolean>>; readonly errors: ReadonlyArray<string> };

// One host's checks on a tab, each failure named.
const checks = (tab: Tab, failures: Array<string>, host: Host) => {
  const fail = (what: string) => {
    failures.push(`${host}: ${what}`);
    console.error(`host proofs: FAIL ${host}: ${what}`);
  };

  const until = async (expression: string, ms = 15_000) => {
    for (let waited = 0; waited < ms; waited += 100) {
      if ((await tab.run(expression).catch(() => false)) === true) return true;
      await wait(100);
    }
    fail(`never ${expression}`);

    return false;
  };

  const ready = async (names: ReadonlyArray<string>) => {
    const done = await until(`${JSON.stringify(names)}.every((n) => (window.__flowReady ?? []).includes(n))`);
    await wait(400);

    return done;
  };

  const text = async (selector: string) =>
    tab.run(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? null`);

  const expectText = async (selector: string, wanted: string) => {
    const found = await text(selector);
    if (found !== wanted) fail(`${selector} shows ${JSON.stringify(found)}, not ${JSON.stringify(wanted)}`);
  };

  const click = (selector: string) => tab.run(`document.querySelector(${JSON.stringify(selector)})?.click()`);

  const report = async () => (await tab.run("window.__flowReport()")) as Report;

  // The server's elements kept and nothing logged; the notes as the server wrote them.
  const firstLoad = async (names: ReadonlyArray<string>) => {
    if (!(await ready(names))) return;
    const { kept, errors } = await report();
    for (const name of names) if (kept[name] !== true) fail(`hydration replaced the ${name} boundary`);
    for (const error of errors) fail(`logged: ${error.slice(0, 300)}`);
    for (const name of names) await expectText(`[data-note="${name}"]`, `${name} from server`);
  };

  // Each badge shown after the free grace is still the server's: the boundary held it.
  const heldBadges = async (names: ReadonlyArray<string>) => {
    await wait(HOLD_MS);
    for (const name of names) await click(`[data-show="${name}"]`);
    await wait(300);
    for (const name of names) await expectText(`[data-badge="${name}"]`, `${name} from server`);
  };

  const noErrors = async () => {
    for (const error of (await report()).errors) fail(`logged: ${error.slice(0, 300)}`);
  };

  // A typed draft beats the server's blank one after a reload, with no mismatch.
  const draftReload = async (names: ReadonlyArray<string>) => {
    await click("[data-type-draft]");
    await wait(600);
    await tab.reload();
    await firstLoad(names);
    await expectText("[data-draft]", "typed");
  };

  return { ready, firstLoad, heldBadges, noErrors, draftReload, click, until, expectText };
};

const trials: Record<Host, (tab: Tab, origin: string, failures: Array<string>) => Promise<void>> = {
  // A layout and two streamed segments, a client navigation, a router-cache replay, a draft reload.
  next: async (tab, origin, failures) => {
    const c = checks(tab, failures, "next");
    await tab.go(origin);
    await c.firstLoad(["layout", "first", "second"]);
    await c.heldBadges(["layout", "first", "second"]);
    await c.click('[data-link="other"]');
    await c.ready(["other"]);
    await c.expectText('[data-note="other"]', "other from server");
    await c.heldBadges(["other"]);
    await tab.run("history.back()");
    await c.until('document.querySelector(\'[data-note="first"]\') !== null');
    await c.expectText('[data-note="first"]', "first from server");
    await c.expectText('[data-note="second"]', "second from server");
    // The replay inserts again the badges that ended while the page was away.
    await c.heldBadges(["first", "second"]);
    await c.noErrors();
    await tab.go(origin);
    await c.draftReload(["layout", "first", "second"]);
  },
  // A request render in getServerSideProps, a next/link navigation, a draft reload.
  "next-pages": async (tab, origin, failures) => {
    const c = checks(tab, failures, "next-pages");
    await tab.go(origin);
    await c.firstLoad(["home"]);
    await c.heldBadges(["home"]);
    await c.click('[data-link="other"]');
    await c.ready(["other"]);
    await c.expectText('[data-note="other"]', "other from server");
    await c.heldBadges(["other"]);
    await c.noErrors();
    await tab.go(origin);
    await c.draftReload(["home"]);
  },
  // Two segments streamed out of order, then a payload fetched after ready.
  "react-stream": async (tab, origin, failures) => {
    const c = checks(tab, failures, "react-stream");
    await tab.go(origin);
    await c.firstLoad(["first", "second"]);
    await c.heldBadges(["first", "second"]);
    await c.click("[data-more]");
    await c.ready(["more"]);
    await c.expectText('[data-note="more"]', "more from server");
    await c.heldBadges(["more"]);
    await c.noErrors();
  },
};

const failures: Array<string> = [];
const browser = await (async () => {
  const tarball = packed();
  for (const host of chosen) {
    console.log(`host proofs: building ${host}`);
    await prepare(host, tarball);
  }

  return chrome();
})().catch((error: unknown) => {
  console.error(`host proofs: ${String(error)}`);
  endAll();
  process.exit(1);
});

try {
  for (const host of chosen) {
    const { origin, server } = await serve(host);
    const tab = await browser.tab();
    console.log(`host proofs: ${host} at ${origin}`);
    try {
      await trials[host](tab, origin, failures);
    } catch (error) {
      failures.push(`${host}: ${String(error)}`);
    } finally {
      await tab.close().catch(() => undefined);
      end(server.child);
      if (server.errors.length > 0) console.error(`host proofs: ${host} server said:\n${server.errors.join("").slice(-2000)}`);
    }
  }
} finally {
  await browser.close().catch(() => undefined);
  endAll();
  clearTimeout(cap);
}

console.log(
  failures.length === 0
    ? `host proofs: ${chosen.join(", ")} passed${plant === "" ? "" : ` with ${plant} planted`}`
    : `host proofs: ${failures.length} failed${plant === "" ? "" : ` (${plant} planted)`}`,
);
process.exit(failures.length === 0 ? 0 : 1);
