import { Head, Html, Main, NextScript } from "next/document";
import { REPORT } from "../shared/report.js";

export default function Document() {
  return (
    <Html lang="en">
      <Head>
        <script dangerouslySetInnerHTML={{ __html: REPORT }} />
      </Head>
      <body>
        <Main />
        <NextScript />
      </body>
    </Html>
  );
}
