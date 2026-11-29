# Server

`import { ... } from "flow-state/server"`

Capturing a Runtime's state on the server for the client.

## dehydrate

*function*

Captures one request's data from a fresh Runtime of `setup`: it readies the Runtime, calls
`prepare` once, settles within `within`, captures, disposes, and resolves the payload.

**When to use**

In a server render, with a setup built from the request's authentication and no persistence.

**Details**

`prepare` is synchronous: it may ensure and create actors and send to them; a promise it returns
is rejected, never awaited. The Runtime is never returned or shared. Its request token is React's
request cache's in a server component render, so a layout and a page of one request share it;
elsewhere each call is its own request.

**Gotchas**

- A setup with persistence is a type error, and rejects with `DehydratePersistentSetup` when
  untyped. Settling past `within` resolves the data present and reports `DehydrateUnsettled`
  where the payload is applied.
- A host with no request cache that captures several segments of one first load must give them
  one request: capture them in one `dehydrate`, or a client before ready refuses the second
  with `HydrationCrossRequest`.
