import { useState } from "react";
import { handle, useActorByRef } from "../../src/react/index.ts";
import { acme, badge } from "./app.ts";
import { Badge } from "./machines/badge.ts";
import { Org } from "./machines/org.ts";

// The workspace header's two controls, written with the bridge (Presentation O8 cases 1 and 6).

/**
 * Case 1: a draft in local state sent by a button (session's workspace header).
 */
export function OrgRename() {
  const org = useActorByRef(acme, {});
  const [draft, setDraft] = useState("");

  return (
    <>
      <input
        aria-label="org name"
        value={draft}
        onChange={(e) => setDraft(e.currentTarget.value)}
      />
      <button
        type="button"
        {...handle(org, { onClick: Org.E.Rename.from(() => ({ name: draft })) })}
      >
        Name org
      </button>
    </>
  );
}

/**
 * Case 6: a control rendered only behind a flag (session's team badge).
 */
export function MaybeBadge({ show }: { readonly show: boolean }) {
  const item = useActorByRef(badge, {});

  return show ? (
    <button type="button" {...handle(item, { onClick: Badge.E.Ping() })}>
      Ping
    </button>
  ) : null;
}
