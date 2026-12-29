// Leave room for page numbers and /more. Prefer paragraph and sentence
// boundaries while keeping a 4,800-code-point Dot answer within three DMs.
const limit = 1750;
const keep = 60000;
const lifetime = 15 * 60_000;
let segmenter;

function cut(points, from) {
  const chunk = points.slice(from, from + limit).join("");
  const min =
    chunk.length - points.slice(from + 1600, from + limit).join("").length;
  for (const boundary of [/\n\n/g, /\n/g, /[。！？；]|[.!?;] |\s/gu]) {
    let last;
    boundary.lastIndex = min - 1;
    for (const match of chunk.matchAll(boundary)) last = match;
    if (last)
      return from + [...chunk.slice(0, last.index + last[0].length)].length;
  }
  // A sequence such as a family emoji may span multiple code points.
  segmenter ??= new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const sample = chunk + points[from + limit];
  const boundary = segmenter.segment(sample).containing(chunk.length)?.index;
  return boundary && boundary >= min && boundary < chunk.length
    ? from + [...chunk.slice(0, boundary)].length
    : from + limit;
}

export function splitReply(value) {
  const text = value.trim();
  if (!text) return ["没有可显示的文字。"];
  if (text.length <= 1800) return [text];
  const points = [];
  for (const ch of text) {
    if (points.length === keep) {
      points.push(..."\n（已显示前 6 万字符，余下内容请让模型分段整理。）");
      break;
    }
    points.push(ch);
  }
  if (points.length <= 1800) return [text];
  const parts = [];
  for (let from = 0; from < points.length; ) {
    const end =
      points.length - from <= limit ? points.length : cut(points, from);
    const body = points.slice(from, end).join("");
    if (body.trim()) parts.push(body);
    from = end;
  }
  // Re-open a split code block in the next bubble. Keep the copyable code
  // separate from the page indicator and /more hint.
  let fence;
  return parts.map((body, i) => {
    const prefix = fence ? fence.open + "\n" : "";
    for (const match of body.matchAll(/^ {0,3}(`{3,}|~{3,})([^\n]*)$/gm)) {
      const [, mark, info] = match;
      if (!fence) {
        // Reserve at most 20 characters for both markers and the language.
        // Keep unusually wide fences literal instead of truncating them.
        const language = /^[\w.+#-]+/.exec(info.trim())?.[0] ?? "";
        if (mark.length <= 10)
          fence = {
            mark,
            open: mark + language.slice(0, 20 - 2 * mark.length),
          };
      } else if (mark.startsWith(fence.mark) && !info.trim()) fence = undefined;
    }
    const end = fence ? (body.endsWith("\n") ? "" : "\n") + fence.mark : "";
    return "〔" + (i + 1) + "/" + parts.length + "〕\n" + prefix + body + end;
  });
}

// Pending pages live only in this listener, one bounded answer per DM or
// group member. Never resend a page on an ambiguous transport failure.
export class ReplyPages {
  #rows = new Map();
  constructor(count = 3) {
    this.count = count;
  }
  start(key, text, count = this.count) {
    this.clear(key);
    const parts = splitReply(text);
    if (parts.length <= count) return parts;
    this.#save(key, parts);
    return this.more(key, count);
  }
  #save(key, parts) {
    const timer = setTimeout(() => this.clear(key), lifetime);
    timer.unref();
    this.#rows.set(key, { parts, timer });
  }
  keepUnsent(key, parts) {
    if (!parts.length) return;
    const row = this.#rows.get(key);
    if (row) {
      const last = parts.length - 1;
      parts[last] = parts[last].replace(/\n\n发送 \/more 继续阅读$/, "");
      row.parts.unshift(...parts);
    } else this.#save(key, parts);
  }
  more(key, count = this.count) {
    const row = this.#rows.get(key);
    if (!row) return ["没有待续的回复。"];
    const messages = row.parts.splice(0, count);
    if (!row.parts.length) this.clear(key);
    else messages[messages.length - 1] += "\n\n发送 /more 继续阅读";
    return messages;
  }
  clear(key) {
    clearTimeout(this.#rows.get(key)?.timer);
    this.#rows.delete(key);
  }
  close() {
    for (const key of this.#rows.keys()) this.clear(key);
  }
}
