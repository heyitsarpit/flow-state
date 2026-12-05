import { Boundary, DraftBox, Providers } from "../shared/views.js";
import { REPORT } from "../shared/report.js";
import { capture } from "../shared/server.js";

export const dynamic = "force-dynamic";

// The layout's own payload: its note, its badge and a blank draft, which a saved draft beats.
export default async function Layout({ children }) {
  const payload = await capture({ layout: "layout from server", draft: "" });

  return (
    <html lang="en">
      <head>
        <script dangerouslySetInnerHTML={{ __html: REPORT }} />
      </head>
      <body>
        <Providers>
          <Boundary name="layout" payload={payload}>
            <DraftBox />
          </Boundary>
          {children}
        </Providers>
      </body>
    </html>
  );
}
