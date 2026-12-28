// Chat bubbles support different subsets of Markdown. Never fetch an image,
// interpret chatbot controls or change the contents of code as part of layout.
const rich =
  /^(?:#{1,6} |[ \t]*[-+*] |> |\d+\. )|(?<![\w*])\*[^*\s][^*\n]*\*(?!\w)|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\]\(https?:\/\//mu;
const heading = /^ {0,3}(#{1,6})[ \t]+(.+)/;
const rule = /^:?-{3,}:?$/;
const cells = (line) =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((v) => v.trim().replaceAll("\\|", "|"));
const tableHeader = (line, divider) => {
  if (
    !divider?.includes("|") ||
    !line.includes("|") ||
    !divider.includes("---")
  )
    return;
  const heads = cells(line);
  const bars = cells(divider);
  if (
    heads.length > 1 &&
    heads.length === bars.length &&
    bars.every((s) => rule.test(s))
  )
    return heads;
};
const neutral = (s) =>
  s
    .replace(/<(?=\s*(?:qqbot|@))/giu, "＜")
    .replace(/@everyone/giu, "＠everyone");
// Keep escaped punctuation, code spans and destinations out of emphasis
// processing. Rewriting a path such as src/__init__.py changes its meaning.
const token =
  /\\[\\`_*~!\[\]]|(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)|(!?)\[([^\]\n]{0,512})\]\(([^()\n]*(?:\([^()\n]*\)[^()\n]*)*)\)|(?:https?:\/\/|[a-z]:[\\/])[^\s<>]+/giu;
function emphasis(part, mode) {
  if (mode === "plain") {
    return part
      .replace(/(\*\*|~~)(.+?)\1/g, "$2")
      .replace(/(?<![\w./\\])__(.+?)__(?![\w./\\])/gu, "$1")
      .replace(/(?<![\w*])\*([^\s*][^*]*?)\*(?!\w)/gu, "$1");
  }
  if (mode === "wx")
    return part.replace(
      /(?<!\*)(\*{1,3})([\p{Script=Han}][^*\n]*?)\1(?!\*)/gu,
      (_, stars, body) => (stars.length > 1 ? "**" + body + "**" : body),
    );
  return part;
}
function link(all, image, title, url, mode) {
  if (!/^https?:\/\/[^\s<>]+$/i.test(url)) {
    if (/^\s*(?:data|javascript|file|qqbot[^:]*):/i.test(url))
      return title || "附件";
    return title && title !== url ? title + "（" + url + "）" : url;
  }
  if (!image && mode !== "plain") return all;
  return title && title !== url ? title + " " + url : url;
}
function inline(value, mode) {
  let result = "",
    from = 0;
  for (const match of value.matchAll(token)) {
    const [all, ticks, code, image, title, url] = match;
    result += emphasis(value.slice(from, match.index), mode);
    if (ticks) result += mode === "wx" ? all : code;
    else if (url !== undefined) result += link(all, image, title, url, mode);
    else result += all;
    from = match.index + all.length;
  }
  return result + emphasis(value.slice(from), mode);
}

function layout(text, mode, compact = false) {
  const rows = text.replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let mark;
  for (let i = 0; i < rows.length; i++) {
    let row = rows[i];
    const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(row);
    if (mark) {
      if (fence?.[1].startsWith(mark) && !fence[2].trim()) {
        if (mode === "wx") out.push(row);
        mark = undefined;
      } else out.push(row);
      continue;
    }
    if (fence) {
      mark = fence[1];
      if (mode === "wx") out.push(row);
      continue;
    }
    const heads = mode !== "wx" && tableHeader(row, rows[i + 1]);
    if (heads) {
      i++;
      const labels = heads.map((v) => inline(v, mode));
      if (compact || !rows[i + 1] || cells(rows[i + 1]).length !== heads.length)
        out.push(labels.join(" · "));
      while (rows[i + 1]?.includes("|")) {
        const data = cells(rows[i + 1]);
        if (data.length !== heads.length) break;
        i++;
        const values = data.map((v) => inline(v, mode));
        out.push(
          compact
            ? values.join(" · ")
            : values.map((v, j) => labels[j] + " " + v).join("　"),
        );
      }
      continue;
    }
    row = row.replace(heading, (_, hashes, title) => {
      if (mode === "plain") return "【" + title + "】";
      if (hashes.length > (mode === "wx" ? 4 : 2)) return "**" + title + "**";
      return hashes + " " + title;
    });
    row = row.replace(
      /^(\s*)[-*+] \[([ xX])\] /,
      (_, space, x) => space + (x === " " ? "☐ " : "☑ "),
    );
    if (mode === "plain")
      row = row.replace(/^(\s*)[-+*] /, "$1• ").replace(/^> /, "│ ");
    if (
      mode === "qq" &&
      /^(?:[-+*] |\d+\. )/.test(row) &&
      out.at(-1)?.trim() &&
      !/^[-+*] |^\d+\. |^#/.test(out.at(-1))
    )
      out.push("");
    out.push(inline(row, mode));
  }
  return out.join("\n");
}

function render(text, mode) {
  const primary = layout(text, mode);
  if (primary.trim() && [...primary].length <= 1800) return primary;
  const compact = layout(text, mode, true);
  return compact.trim() && [...compact].length <= 1800 ? compact : text;
}
export function weixinText(text) {
  return render(text, "wx");
}
export function qqBody(text, tag = "") {
  // QQ does not document code fences. Use literal plain text for code and
  // local paths. Protect group mentions independently of the chosen format.
  const markdown =
    tag ||
    (rich.test(text) &&
      !/`|^ *~~~|!\[|<|(?:file|qqbot[^:\s]*):|[a-z]:\\/imu.test(text));
  const content = neutral(render(text, markdown ? "qq" : "plain"));
  return markdown
    ? { msg_type: 2, markdown: { content: tag + content } }
    : { msg_type: 0, content };
}
