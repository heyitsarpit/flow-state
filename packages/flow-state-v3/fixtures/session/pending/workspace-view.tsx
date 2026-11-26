import { Option } from "effect";
import { useState } from "react";
import type { Actor, App, RuntimeSetup } from "../../../src/index.ts";
import { FlowProvider, useActorByRef, useView } from "../../../src/react/index.ts";
import {
  acme,
  badge,
  coreTeam,
  globex,
  guestBadge,
  guestSession,
  guestTeam,
  mainSession,
} from "../app.ts";
import { Badge } from "../machines/badge.ts";
import { Org } from "../machines/org.ts";
import { Session } from "../machines/session.ts";
import { Team } from "../machines/team.ts";

const rowStatus = (
  row: Option.Option<{
    readonly pending: boolean;
    readonly uncertain: boolean;
    readonly waiting: boolean;
  }>,
) =>
  Option.match(row, {
    onNone: () => "Idle",
    onSome: (r) =>
      r.pending ? "Pending" : r.uncertain ? "Uncertain" : r.waiting ? "Waiting" : "Done",
  });

/**
 * Renders the main badge leaf in the four-layer organization-to-badge context tree.
 *
 * **When to use**
 *
 * Mounted inside {@link WorkspaceHeader} to show context-propagated team updates without extra reads.
 */
export function TeamBadge() {
  const item = useActorByRef(badge, {});
  const pings = useView(item, (s) => s.memory.pings);
  const team = useView(item, (s) => s.context.team);
  const issues = useView(item, (s) => s.issues.map((i) => i.code).join(","));

  return (
    <div data-badge="main" data-team={team} data-pings={pings} data-badge-issues={issues}>
      <span>{team}</span>
      <output>{pings}</output>
      <button type="button" onClick={() => item.send(Badge.E.Ping())}>
        Ping
      </button>
    </div>
  );
}

function GuestBadgeEnsurer() {
  const guest = useActorByRef(guestBadge, {});
  const pings = useView(guest, (s) => s.memory.pings);

  return (
    <button type="button" onClick={() => guest.send(Badge.E.Ping())}>
      Ping guest ({pings})
    </button>
  );
}

function GuestBadgeStatus({ actor }: { readonly actor: Actor<typeof Badge> }) {
  const pings = useView(actor, (s) => s.memory.pings);

  return <span data-guest-badge={pings}>{pings}</span>;
}

/**
 * Renders organization, session, team, and guest hierarchy views and interactive controls.
 *
 * **When to use**
 *
 * Mount inside {@link FlowProvider} configured with the `workspace` app setup.
 *
 * **Details**
 *
 * Demonstrates singleton context propagation, nullable guest lookup via `useActorByRef(guestBadge)`,
 * operation status inspection via `Session.O.signIn.get`, and per-actor issue display.
 */
export function WorkspaceHeader({
  showBadge,
  ensureGuest,
}: {
  readonly showBadge: boolean;
  readonly ensureGuest: boolean;
}) {
  const org = useActorByRef(acme, {});
  const session = useActorByRef(mainSession, {});
  const team = useActorByRef(coreTeam, {});
  const guest = useActorByRef(guestBadge);
  const altOrg = useActorByRef(globex);
  const altSession = useActorByRef(guestSession);
  const altTeam = useActorByRef(guestTeam);

  const [orgInput, setOrgInput] = useState("Acme");
  const [userInput, setUserInput] = useState("ada");
  const [teamInput, setTeamInput] = useState("Core");

  const orgName = useView(org, (s) => s.memory.name);
  const orgIssues = useView(org, (s) => s.issues.map((i) => i.code).join(","));
  const user = useView(session, (s) => s.memory.user);
  const displayName = useView(session, (s) => s.memory.displayName);
  const notice = useView(session, (s) => s.memory.notice);
  const sessionState = useView(session, (s) => s.state);
  const signInStatus = useView(session, (s) => rowStatus(Session.O.signIn.get(s.operations, {})));
  const sessionIssues = useView(session, (s) => s.issues.map((i) => i.code).join(","));
  const teamName = useView(team, (s) => s.memory.name);
  const teamIssues = useView(team, (s) => s.issues.map((i) => i.code).join(","));

  return (
    <header
      data-signin-op={signInStatus}
      data-org-issues={orgIssues}
      data-team-issues={teamIssues}
      data-issues={sessionIssues}
      data-alt-present={[altOrg !== null, altSession !== null, altTeam !== null].join(",")}
    >
      <h1 data-org={orgName}>{orgName}</h1>
      <p data-session-state={sessionState} data-user={user} data-display-name={displayName}>
        {displayName || user}
      </p>
      {notice !== "" ? <p data-notice={notice}>{notice}</p> : null}
      <p data-team-name={teamName}>{teamName}</p>
      {guest === null ? (
        <span data-guest-badge="none">none</span>
      ) : (
        <GuestBadgeStatus actor={guest} />
      )}
      {ensureGuest ? <GuestBadgeEnsurer /> : null}
      {showBadge ? <TeamBadge /> : null}
      <input
        aria-label="org name"
        value={orgInput}
        onChange={(event) => setOrgInput(event.currentTarget.value)}
      />
      <button type="button" onClick={() => org.send(Org.E.Rename({ name: orgInput }))}>
        Name org
      </button>
      <input
        aria-label="user name"
        value={userInput}
        onChange={(event) => setUserInput(event.currentTarget.value)}
      />
      <button type="button" onClick={() => session.send(Session.E.SignIn({ user: userInput }))}>
        Sign in Ada
      </button>
      <button type="button" onClick={() => session.send(Session.E.Retry())}>
        Retry sign-in
      </button>
      <button type="button" onClick={() => session.send(Session.E.GiveUp())}>
        Give up sign-in
      </button>
      <button type="button" onClick={() => session.send(Session.E.SignOut())}>
        Sign out
      </button>
      <input
        aria-label="team name"
        value={teamInput}
        onChange={(event) => setTeamInput(event.currentTarget.value)}
      />
      <button type="button" onClick={() => team.send(Team.E.Rename({ name: teamInput }))}>
        Name team
      </button>
    </header>
  );
}

/**
 * Mounts the workspace header under one {@link FlowProvider}; switching `setup` tests Provider grace.
 *
 * **When to use**
 *
 * Top-level shell wrapper in session browser tests and workspace demos.
 */
export function WorkspacePage<R, A extends App>({
  setup,
  showBadge,
  ensureGuest,
}: {
  readonly setup: RuntimeSetup<R, A>;
  readonly showBadge: boolean;
  readonly ensureGuest: boolean;
}) {
  return (
    <FlowProvider setup={setup}>
      <WorkspaceHeader showBadge={showBadge} ensureGuest={ensureGuest} />
    </FlowProvider>
  );
}
