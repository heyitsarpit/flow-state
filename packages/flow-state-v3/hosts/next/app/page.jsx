import Link from "next/link";
import { Suspense } from "react";
import { Boundary } from "../shared/views.js";
import { capture } from "../shared/server.js";

export const dynamic = "force-dynamic";

// A segment streamed after `ms`, with its own payload: the later one is sent first.
async function Segment({ name, ms }) {
  await new Promise((resolve) => setTimeout(resolve, ms));

  return <Boundary name={name} payload={await capture({ [name]: `${name} from server` })} />;
}

export default function Page() {
  return (
    <main>
      <Link href="/other" data-link="other">
        other
      </Link>
      <Suspense fallback={<p>first loading</p>}>
        <Segment name="first" ms={700} />
      </Suspense>
      <Suspense fallback={<p>second loading</p>}>
        <Segment name="second" ms={200} />
      </Suspense>
    </main>
  );
}
