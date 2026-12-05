// The Markdown the generated pages use: headings, paragraphs, bullet lists, fenced code, and inline
// code, bold, emphasis and links. Everything else is escaped text.
const escaped = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const inline = (text: string) =>
  escaped(text)
    .replaceAll(/`([^`]+)`/gu, "<code>$1</code>")
    .replaceAll(/\*\*([^*]+)\*\*/gu, "<strong>$1</strong>")
    .replaceAll(/(?<![*\w])\*([^*]+)\*(?![*\w])/gu, "<em>$1</em>")
    .replaceAll(/\[([^\]]+)\]\(([^)]+)\)/gu, '<a href="$2">$1</a>');

export const code = (text: string) => `<pre><code>${escaped(text)}</code></pre>`;

export const html = (markdown: string): string => {
  const out: Array<string> = [];
  const lines = markdown.split("\n");
  let paragraph: Array<string> = [];
  let list: Array<string> = [];

  const closeParagraph = () => {
    if (paragraph.length > 0) out.push(`<p>${inline(paragraph.join(" "))}</p>`);
    paragraph = [];
  };

  const closeList = () => {
    if (list.length > 0)
      out.push(`<ul>${list.map((item) => `<li>${inline(item)}</li>`).join("")}</ul>`);
    list = [];
  };

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? "";
    const heading = /^(#{1,3}) (.+)$/u.exec(line);

    if (line.startsWith("```")) {
      closeParagraph();
      closeList();
      const body: Array<string> = [];

      for (index++; index < lines.length && !(lines[index] ?? "").startsWith("```"); index++)
        body.push(lines[index] ?? "");
      out.push(code(body.join("\n")));
    } else if (heading !== null) {
      closeParagraph();
      closeList();
      const level = heading[1]?.length ?? 1;
      const id = (heading[2] ?? "").toLowerCase().replaceAll(/[^a-z0-9]+/gu, "-");
      out.push(`<h${level} id="${id}">${inline(heading[2] ?? "")}</h${level}>`);
    } else if (line.startsWith("- ")) {
      closeParagraph();
      list.push(line.slice(2));
    } else if (line.trim() === "") {
      closeParagraph();
      closeList();
    } else paragraph.push(line.trim());
  }

  closeParagraph();
  closeList();

  return out.join("\n");
};
