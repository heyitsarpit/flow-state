import { Duration } from "effect";
import { Story } from "../../../src/host/testing/index.ts";
import { runRules } from "../../rules.ts";
import { RuntimeDefaults } from "../../../src/index.ts";
import { Git } from "../../services/git/server/git.ts";
import { GitFake, GitFakeSteadfast } from "../../services/git/server/layer.ts";
import { lanesGrownSetup, secondSerialize, serializeClient } from "../app.ts";
import { Serialize } from "../machines/clients.ts";

/**
 * The grown lanes app over the Git port fake, with no steps yet.
 */
export const grownStory = (id: string) =>
  Story.app(lanesGrownSetup, { id, fixtures: [GitFake], runRules });

const commit = (repo: string) => Serialize.E.Commit({ repo });

/**
 * Two `serialize` clients commit to the same repository; the first one's answer is lost.
 */
export const oneKeyTwoActors = grownStory("lanes/one-key-two-actors")
  .ensure(serializeClient)
  .ensure(secondSerialize)
  .world(Git.sync.drop({ at: "response" }))
  .send(serializeClient, commit("flow"))
  .send(secondSerialize, commit("flow"))
  .checkpoint("settled");

const withWork = (id: string) =>
  grownStory(id)
    .ensure(serializeClient)
    .world(Git.sync.hold())
    .send(serializeClient, commit("a"))
    .send(serializeClient, commit("a"))
    .world(Git.sync.drop({ at: "response" }))
    .send(serializeClient, commit("b"))
    .send(serializeClient, commit("c"))
    .world(Git.sync.hold({ at: "response" }))
    .send(serializeClient, commit("d"));

/**
 * The Runtime is disposed with a running head on one key, a queued commit behind it, a held lane
 * on another and a head whose answer is held on a third; the tab reloads after the disposal's
 * bound.
 */
export const disposedWithWork = withWork("lanes/disposed-with-work")
  .checkpoint("busy")
  .disposeRuntime()
  .advance("6 seconds")
  .reload()
  .checkpoint("reloaded");

/**
 * The same work when the tab reloads.
 */
export const reloadedWithWork = withWork("lanes/reloaded-with-work")
  .checkpoint("busy")
  .reload()
  .checkpoint("reloaded");

/**
 * L3: the Runtime is disposed with a sync on the wire and a second queued behind it; the head
 * answers inside the disposal's bound, and the disposal runs to a millisecond short of its bound.
 */
export const answeredWhileDisposing = grownStory("lanes/answered-while-disposing")
  .ensure(serializeClient)
  .world(Git.sync.hold())
  .send(serializeClient, Serialize.E.Commit({ repo: "flow" }))
  .send(serializeClient, Serialize.E.Commit({ repo: "flow" }))
  .disposeRuntime()
  .advance("1 second")
  .world(Git.sync.release())
  .checkpoint("answered")
  .advance(Duration.millis(Duration.toMillis(RuntimeDefaults.disposalBound) - 1))
  .checkpoint("disposed");

/**
 * A sync on the wire over a network that will not interrupt it is cancelled, and the Runtime is
 * disposed before the call settles: the head waits out the disposal's bound as it would on the wire.
 */
export const cancelledThenDisposed = Story.app(lanesGrownSetup, {
  id: "lanes/cancelled-then-disposed",
  fixtures: [GitFakeSteadfast],
  runRules,
})
  .ensure(serializeClient)
  .world(Git.sync.hold())
  .send(serializeClient, commit("flow"))
  .send(serializeClient, Serialize.E.Cancel({ repo: "flow" }))
  .checkpoint("cancelling")
  .disposeRuntime()
  .advance(Duration.millis(Duration.toMillis(RuntimeDefaults.disposalBound) - 1))
  .checkpoint("within")
  .advance("1 millis")
  .checkpoint("disposed")
  .world(Git.sync.release());
