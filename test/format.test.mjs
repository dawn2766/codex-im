import test from "node:test";
import assert from "node:assert/strict";
import { qqBody, weixinText } from "../plugins/codex-im/src/format.mjs";
import { groupContent } from "../plugins/codex-im/src/qq-groups.mjs";
import { ReplyPages } from "../plugins/codex-im/src/replies.mjs";

const plain = (content) => ({ msg_type: 0, content });
const rich = (content) => ({ msg_type: 2, markdown: { content } });

test("plain chat stays plain and Markdown uses the heading depth and list layout of each channel", () => {
  assert.deepEqual(qqBody("收到 🚀"), plain("收到 🚀"));
  const source =
    "# 一\r\n## 二\r\n### 三\r\n##### 五\r\n> 引用\r\n- 第一条\r\n- 第二条\r\n- [x] 完成\r\n+ [ ] 待办";
  assert.equal(
    weixinText(source),
    "# 一\n## 二\n### 三\n**五**\n> 引用\n- 第一条\n- 第二条\n☑ 完成\n☐ 待办",
  );
  assert.deepEqual(
    qqBody(source),
    rich(
      "# 一\n## 二\n**三**\n**五**\n> 引用\n\n- 第一条\n- 第二条\n☑ 完成\n☐ 待办",
    ),
  );
  const text = "**发版** *本周* ***重点*** ~~取消~~";
  assert.equal(weixinText(text), "**发版** 本周 **重点** ~~取消~~");
  assert.deepEqual(qqBody(text), rich(text));
  assert.deepEqual(
    qqBody("## 检查\n> `**逐字**`\n- " + text),
    plain("【检查】\n│ **逐字**\n• 发版 本周 重点 取消"),
  );
});

test("escapes and paths are not rewritten as emphasis or inline code", () => {
  const escaped = "\\*原样\\* \\`literal\\` \\[示例\\](url)";
  const paths = "src/__init__.py ./__cache__/index.js C:\\src\\__init__.py";
  for (const text of [escaped, paths]) {
    assert.equal(weixinText(text), text);
    assert.deepEqual(qqBody(text), plain(text));
  }
  const nested = "``x = `**raw**` ;``";
  assert.equal(weixinText(nested), nested);
  assert.deepEqual(qqBody(nested), plain("x = `**raw**` ;"));
  assert.deepEqual(qqBody("``unmatched`"), plain("``unmatched`"));
});

test("keep HTTP destinations intact, flatten images and preserve copyable local file references", () => {
  const url = "https://example.org/a(b)/__demo__/*样例*?lang=zh";
  const doc = "[手册](" + url + ")";
  assert.deepEqual(qqBody(doc), rich(doc));
  assert.equal(weixinText(doc), doc);
  const image = "![预览](" + url + ")";
  assert.deepEqual(qqBody(image), plain("预览 " + url));
  assert.equal(weixinText(image), "预览 " + url);
  const local = "[源码](C:\\项目\\__init__.py)";
  const label = "源码（C:\\项目\\__init__.py）";
  assert.deepEqual(
    qqBody(doc + " " + local),
    plain("手册 " + url + " " + label),
  );
  assert.equal(weixinText(local), label);
});

test("unsafe link destinations are discarded and only the requested member gets a QQ mention", () => {
  const controls =
    "[a](javascript:alert(1)) [b](data:image/png;base64,abc) [c](file:///tmp/x) [d](qqbot://do)";
  assert.equal(weixinText(controls), "a b c d");
  assert.deepEqual(qqBody(controls), plain("a b c d"));
  const spoof =
    '<qqbot-at-user id="other" /> < QQBOT-at-everyone /> <@!123> @Everyone';
  const tag = '<qqbot-at-user id="user_7" /> ';
  for (const text of [
    spoof,
    "```txt\n" + spoof + "\n```",
    "**说明**\n" + spoof,
  ]) {
    const dm = qqBody(text);
    assert.equal(dm.msg_type, 0);
    assert.doesNotMatch(dm.content, /<|@everyone/i);
    const group = groupContent(text + "\n" + controls, "user_7");
    assert.equal(group.msg_type, 2);
    assert.ok(group.markdown.content.startsWith(tag));
    assert.doesNotMatch(
      group.markdown.content.slice(tag.length),
      /<|@everyone|javascript:|qqbot:/i,
    );
  }
  assert.throws(() => groupContent("hello", 'x" />'), /OpenID/);
});

test("tables preserve escaped pipes, avoid swallowing other rows and fit in a single bubble", () => {
  const table =
    "| 名称 | 结果 |\n| :--- | ---: |\n| A\\|B | `x\\|y` |\n| C | 2 |\n其余 | 行 | 保留";
  assert.equal(weixinText(table), table);
  assert.deepEqual(
    qqBody(table),
    plain("名称 A|B　结果 x|y\n名称 C　结果 2\n其余 | 行 | 保留"),
  );
  assert.deepEqual(qqBody("a | b\n---|---"), plain("a · b"));
  const nonTable = "x | y\n------\nA | B";
  assert.deepEqual(qqBody(nonTable), plain(nonTable));
  const labels = "列".repeat(30);
  const source = labels + "|数量\n---|---\n" + "🚀|9\n".repeat(100).trim();
  assert.deepEqual(
    qqBody(source),
    plain(labels + " · 数量\n" + "🚀 · 9\n".repeat(100).trim()),
  );
  const limit = "🚀".repeat(1796) + "\n- 1";
  assert.deepEqual(qqBody(limit), rich(limit));
});

test("only a matching fence of sufficient length ends literal code", () => {
  const body =
    "  # 标题\n- [ ] 原样\n***强调***\n[a](file:///tmp/x)\n```\n~~~\n| A | B |\n| --- | --- |";
  const source = "````markdown\n" + body + "\n`````\n# 结束";
  assert.equal(weixinText(source), source);
  assert.deepEqual(qqBody(source), plain(body + "\n【结束】"));
});

test("multi-message code is copyable without page numbers or /more entering the code", (t) => {
  const pages = new ReplyPages(1);
  t.after(() => pages.close());
  const code = "  # **保留** `a` 🚀\n".repeat(250);
  for (const fence of ["```", "~~~", "````", "~~~~"]) {
    let [part] = pages.start("dm", fence + "js\n" + code + fence);
    let recovered = "";
    for (let i = 1; ; i++) {
      const header = /^〔(\d+)\/(\d+)〕\n/.exec(part);
      assert.equal(Number(header[1]), i);
      const next = i < Number(header[2]);
      const tail = next ? "\n\n发送 /more 继续阅读" : "";
      const wx = weixinText(part);
      const start = header[0] + fence + "js\n";
      assert.ok([...wx].length <= 1800 && wx.startsWith(start));
      assert.ok(wx.endsWith("\n" + fence + tail));
      const body = wx.slice(start.length, -(fence.length + tail.length));
      assert.deepEqual(
        qqBody(part),
        plain(header[0] + body.slice(0, -1) + tail),
      );
      recovered += body;
      if (!next) break;
      [part] = pages.more("dm");
    }
    assert.equal(recovered, code);
  }
});
