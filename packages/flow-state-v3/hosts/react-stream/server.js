// A plain React 18 host: the page streamed with renderToPipeableStream, its browser bundle built
// by Vite into dist/, and a later payload served at /more.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createElement as h } from "react";
import { renderToPipeableStream } from "react-dom/server";
import { Document } from "./page.js";
import { capture } from "./shared/server.js";

const port = Number(process.argv[2]);
const bundle = readFileSync(new URL("./dist/client.js", import.meta.url));

// The payload as JSON a script element may hold.
const asText = (payload) => JSON.stringify(payload).replaceAll("<", "\\u003c");

createServer((request, response) => {
  if (request.url === "/client.js") {
    response.setHeader("content-type", "text/javascript");
    response.end(bundle);
  } else if (request.url === "/more") {
    void capture({ more: "more from server" }).then((payload) => {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(payload));
    });
  } else if (request.url === "/") {
    void capture({ first: "first from server", second: "second from server" }).then((payload) => {
      const stream = renderToPipeableStream(
        h(Document, { payloadText: asText(payload), waits: new Map() }),
        {
          bootstrapModules: ["/client.js"],
          onShellReady: () => {
            response.setHeader("content-type", "text/html");
            stream.pipe(response);
          },
          onError: (error) => console.error(error),
        },
      );
    });
  } else {
    response.statusCode = 404;
    response.end();
  }
}).listen(port, "127.0.0.1");
