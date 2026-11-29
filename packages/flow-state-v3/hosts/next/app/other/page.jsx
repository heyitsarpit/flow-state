import Link from "next/link";
import { Boundary } from "../../shared/views.js";
import { capture } from "../../shared/server.js";

export const dynamic = "force-dynamic";

// The page a client navigation reaches, with its own payload, applied after ready.
export default async function Other() {
  return (
    <main>
      <Link href="/" data-link="home">
        home
      </Link>
      <Boundary name="other" payload={await capture({ other: "other from server" })} />
    </main>
  );
}
