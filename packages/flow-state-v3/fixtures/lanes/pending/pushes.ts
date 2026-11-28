import { Layer } from "effect";
import { actorRef, app, runtimeSetup } from "../../../src/index.ts";
import { layerIndexedDb } from "../../../src/host/persistence.ts";
import { Fake, Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { GitLive } from "../../services/git/adapters/git.ts";
import { Git } from "../../services/git/server/git.ts";
import { GitFake } from "../../services/git/server/layer.ts";
import { GitFakeSteadfast } from "../server/layer.ts";
import { Pushes, PushesMachine } from "../machines/pushes.ts";

/**
 * The lanes app with the push queue alone, until the queue joins the grown app.
 */
export const lanesPushes = app({ id: "lanes", machines: { pushes: PushesMachine } });

/**
 * The push queue's real setup: the Git host over HTTP, persisted, each capture written at once.
 */
export const lanesPushesSetup = runtimeSetup({
  app: lanesPushes,
  services: Layer.merge(GitLive("https://git.example"), layerIndexedDb()),
  scope: "lanes",
  persistence: { captureMs: 0 },
});

/**
 * The push queue the stories use.
 */
export const pushesClient = actorRef(PushesMachine, "pushes-1");

const pushesStory = (id: string) =>
  Story.app(lanesPushesSetup, { id, fixtures: [GitFake], runRules }).ensure(pushesClient);

const flow = { repo: "flow" };

const docs = { repo: "docs" };

/**
 * A push's answer is lost and a second push waits behind it. The first is sent again and lands,
 * so the second goes out; the user then gives up from the first push's notice, still on screen.
 * The give-up misses: the second push lands, never cancelled.
 */
export const staleGiveUp = pushesStory("lanes/pushes-stale-give-up")
  .world(Git.sync.drop({ at: "response" }))
  .send(pushesClient, Pushes.E.Push({ ...flow, head: "h1" }))
  .send(pushesClient, Pushes.E.Push({ ...flow, head: "h2" }))
  .world(Git.sync.hold({ times: 2 }))
  .send(pushesClient, Pushes.E.Again(flow))
  .world(Git.sync.release())
  .checkpoint("second on the wire")
  .send(pushesClient, Pushes.E.GiveUp(flow))
  .checkpoint("given up")
  .world(Git.sync.release())
  .advance("1 second")
  .checkpoint("end");

/**
 * A push's answer is lost and a second push waits behind it; the user gives up from the notice:
 * the first push is let go and the second goes out and lands.
 */
export const giveUpHeld = pushesStory("lanes/pushes-give-up-held")
  .world(Git.sync.drop({ at: "response" }))
  .send(pushesClient, Pushes.E.Push({ ...flow, head: "h1" }))
  .send(pushesClient, Pushes.E.Push({ ...flow, head: "h2" }))
  .send(pushesClient, Pushes.E.GiveUp(flow))
  .advance("1 second")
  .checkpoint("end");

/**
 * A push's answer is lost and the tab reloads; the restored push is sent again and lands, a new
 * push goes out, and the user gives up from the notice saved before the reload. The give-up
 * misses: the new push lands, never cancelled.
 */
export const staleAfterReload = pushesStory("lanes/pushes-stale-after-reload")
  .world(Git.sync.drop({ at: "response" }))
  .send(pushesClient, Pushes.E.Push({ ...flow, head: "h1" }))
  .checkpoint("unsure")
  .reload()
  .checkpoint("restored")
  .send(pushesClient, Pushes.E.Again(flow))
  .world(Git.sync.hold())
  .send(pushesClient, Pushes.E.Push({ ...flow, head: "h3" }))
  .send(pushesClient, Pushes.E.GiveUp(flow))
  .checkpoint("given up")
  .world(Git.sync.release())
  .advance("1 second")
  .checkpoint("end");

/**
 * Two repositories' pushes both lose their answers, docs first; the notice shows the flow push,
 * and a give-up names docs: it misses, and the docs push stays held.
 */
export const otherRepository = pushesStory("lanes/pushes-other-repository")
  .world(Git.sync.drop({ at: "response" }))
  .send(pushesClient, Pushes.E.Push({ ...docs, head: "d1" }))
  .world(Git.sync.drop({ at: "response" }))
  .send(pushesClient, Pushes.E.Push({ ...flow, head: "h1" }))
  .send(pushesClient, Pushes.E.GiveUp(docs))
  .checkpoint("given up");

/**
 * A push's answer is lost; it is sent again and lands. The next push is turned away with a retry
 * hint the client cannot read, so its ending is kept unheard and blocks the repository. The user
 * then gives up from the old notice: the give-up misses, and the kept ending stays kept.
 */
export const nothingLeft = pushesStory("lanes/pushes-nothing-left")
  .world(Git.sync.drop({ at: "response" }))
  .send(pushesClient, Pushes.E.Push({ ...flow, head: "h1" }))
  .send(pushesClient, Pushes.E.Again(flow))
  .world(Git.rateLimit({ retryAfterMs: -1 }))
  .send(pushesClient, Pushes.E.Push({ ...flow, head: "h2" }))
  .advance("1 second")
  .checkpoint("kept")
  .send(pushesClient, Pushes.E.GiveUp(flow))
  .checkpoint("given up");

/**
 * A push's answer is lost and the tab reloads; the user gives up from the notice saved before the
 * reload: the restored push is let go, and the next push goes out and lands.
 */
export const giveUpRestored = pushesStory("lanes/pushes-give-up-restored")
  .world(Git.sync.drop({ at: "response" }))
  .send(pushesClient, Pushes.E.Push({ ...flow, head: "h1" }))
  .reload()
  .checkpoint("restored")
  .send(pushesClient, Pushes.E.GiveUp(flow))
  .send(pushesClient, Pushes.E.Push({ ...flow, head: "h2" }))
  .advance("1 second")
  .checkpoint("end");

/**
 * A push is on the wire and no push was ever unsure; a give-up names no push: it misses, and the
 * push lands.
 */
export const noNotice = pushesStory("lanes/pushes-no-notice")
  .world(Git.sync.hold())
  .send(pushesClient, Pushes.E.Push({ ...flow, head: "h1" }))
  .send(pushesClient, Pushes.E.GiveUp(flow))
  .checkpoint("given up")
  .world(Git.sync.release())
  .advance("1 second")
  .checkpoint("end");

/**
 * Over a network that runs a sent tag to its answer, a tag is out when a newer tag replaces it:
 * the older tag's mark stays under the newer one until the older call ends.
 */
export const tagReplaced = Story.app(lanesPushesSetup, {
  id: "lanes/pushes-tag-replaced",
  fixtures: [GitFakeSteadfast],
  runRules,
})
  .ensure(pushesClient)
  .advance("1 second")
  .world(Git.sync.hold())
  .send(pushesClient, Pushes.E.Tag(flow))
  .send(pushesClient, Pushes.E.Tag(flow))
  .checkpoint("replaced")
  .world(Git.sync.release())
  .advance("1 second")
  .checkpoint("end");

/**
 * A push is on the wire, laying its head over the remote head shown, and the user stops it: the
 * interruption wins, the push ends unsure, and the head it laid stays shown, marked predicted,
 * while the remote head asked again is still out, not dropped back the moment it is stopped.
 */
export const stopOnWire = pushesStory("lanes/pushes-stop-on-wire")
  .advance("1 second")
  .world(Git.sync.hold())
  .send(pushesClient, Pushes.E.Push({ ...flow, head: "pushing" }))
  .checkpoint("pushing")
  .world(Git.remoteHead.hold())
  .send(pushesClient, Pushes.E.Stop(flow))
  .advance("1 second")
  .checkpoint("stopped");

/**
 * The queue while idle, then unsure, for asking whether a dismiss would be taken in each.
 */
export const dismissStates = pushesStory("lanes/pushes-dismiss-states")
  .checkpoint("idle")
  .world(Git.sync.drop({ at: "response" }))
  .send(pushesClient, Pushes.E.Push({ ...flow, head: "h1" }))
  .checkpoint("unsure");

/**
 * The remote head is asked when the queue opens, its answer held, and shown once it lands.
 */
export const headShown = Story.app(lanesPushesSetup, {
  id: "lanes/pushes-head-shown",
  fixtures: [GitFake],
  runRules,
})
  .world(Git.remoteHead.hold())
  .ensure(pushesClient)
  .checkpoint("asked")
  .world(Git.remoteHead.release())
  .advance("1 second")
  .checkpoint("shown");

/**
 * The records an older build left for the queue: a push of `flow` whose saved input this build
 * cannot read, so its lane is carried under `flow`'s key.
 */
export const carriedRecords: ReadonlyArray<readonly [string, string]> = [
  [
    "actor/Lanes/pushes/pushes-1",
    String.raw`{"body":{"graph":{},"instances":{},"memory":{"pushed":0,"repo":"flow","unsure":null},"schedules":{},"slots":{},"state":"OPEN.IDLE"},"format":9}`,
  ],
  [
    "work/Lanes/pushes/pushes-1",
    String.raw`{"body":{"lanes":{"":{"Lanes/push":{"{\"repo\":\"flow\"}":{"displaced":[],"head":{"attempt":"att-000000000000000000006f6c643a3031-1","claims":[],"hold":"Out","rest":{"repo":"flow"},"retryCount":0},"queue":[]}}}},"rows":[]},"format":9}`,
  ],
];

/**
 * Over those records, a give-up names no push: it misses, and the carried lane still holds
 * `flow`, so a new push of `flow` is turned away.
 */
export const carriedKept = Story.app(lanesPushesSetup, {
  id: "lanes/pushes-carried-kept",
  fixtures: [GitFake],
  runRules,
})
  .world(...carriedRecords.map(([key, text]) => Fake.storage.put(key, text)))
  .reload({ reattach: false })
  .ensure(pushesClient)
  .send(pushesClient, Pushes.E.GiveUp(flow))
  .send(pushesClient, Pushes.E.Push({ ...flow, head: "h1" }))
  .advance("1 second")
  .checkpoint("end");

/**
 * Over the same records, with no give-up, a new push of `flow` is turned away by the carried lane.
 */
export const carriedHolds = Story.app(lanesPushesSetup, {
  id: "lanes/pushes-carried-holds",
  fixtures: [GitFake],
  runRules,
})
  .world(...carriedRecords.map(([key, text]) => Fake.storage.put(key, text)))
  .reload({ reattach: false })
  .ensure(pushesClient)
  .send(pushesClient, Pushes.E.Push({ ...flow, head: "h1" }))
  .advance("1 second")
  .checkpoint("end");
