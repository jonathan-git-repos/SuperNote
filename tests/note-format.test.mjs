import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

// Transpile src/lib/noteFormat.ts on the fly for Node's built-in test runner.
const srcPath = path.resolve("src/lib/noteFormat.ts");
const source = fs.readFileSync(srcPath, "utf8");
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const mod = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
const { noteTextToHtml, parseNoteLine, serializeNoteElement } = mod;

// Minimal DOM node helper for testing serializeNoteElement without jsdom.
function textNode(value) {
  return { nodeType: 3, nodeValue: value, childNodes: [] };
}

function elNode(tagName, children = [], style = {}) {
  return {
    nodeType: 1,
    tagName: tagName.toUpperCase(),
    childNodes: children,
    get firstChild() {
      return children[0] ?? null;
    },
    style,
  };
}

test("noteTextToHtml renders **bold**, preserves tabs/newlines, and escapes HTML", () => {
  assert.equal(noteTextToHtml(""), "");
  assert.equal(noteTextToHtml("hello **world**"), "hello <strong>world</strong>");
  assert.equal(noteTextToHtml("\t**标题**\n\t\t正文"), "\t<strong>标题</strong>\n\t\t正文");
  assert.equal(
    noteTextToHtml("<b>raw</b> **<script>x</script>**"),
    "&lt;b&gt;raw&lt;/b&gt; <strong>&lt;script&gt;x&lt;/script&gt;</strong>",
  );
  // Unmatched or pure-asterisk markers stay literal.
  assert.equal(noteTextToHtml("2 ** 3 and ***"), "2 ** 3 and ***");
  assert.deepEqual(parseNoteLine("**a** and **b**"), [
    { text: "a", bold: true },
    { text: " and ", bold: false },
    { text: "b", bold: true },
  ]);
});

test("serializeNoteElement serializes bold tags, tabs, divs, and brs cleanly", () => {
  // 1. Plain + <strong> + tabs
  const root1 = elNode("div", [
    textNode("\t"),
    elNode("strong", [textNode("重要")]),
    textNode("\n\t\t说明"),
  ]);
  assert.equal(serializeNoteElement(root1), "\t**重要**\n\t\t说明");

  // 2. Tabs inside <b> are normalized outside **...**
  const root2 = elNode("div", [elNode("b", [textNode("\t加粗行")])]);
  assert.equal(serializeNoteElement(root2), "\t**加粗行**");

  // 3. Chromium div-wrapped lines with empty <div><br></div> line
  const root3 = elNode("div", [
    elNode("div", [elNode("b", [textNode("第一行")])]),
    elNode("div", [elNode("br")]),
    elNode("div", [textNode("\t第三行")]),
  ]);
  assert.equal(serializeNoteElement(root3), "**第一行**\n\n\t第三行");

  // 4. Inline text followed by <div> + styled bold span
  const root4 = elNode("div", [
    textNode("hello"),
    elNode("div", [elNode("span", [textNode("bold")], { fontWeight: "700" })]),
  ]);
  assert.equal(serializeNoteElement(root4), "hello\n**bold**");

  // 5. Adjacent bold spans merge and pure-whitespace bold stays plain
  const root5 = elNode("div", [
    elNode("b", [textNode("foo")]),
    elNode("strong", [textNode("bar")]),
    elNode("b", [textNode("   ")]),
    textNode("baz"),
  ]);
  assert.equal(serializeNoteElement(root5), "**foobar**   baz");

  // 6. Empty editor with dangling <br> serializes to ""
  const root6 = elNode("div", [elNode("br")]);
  assert.equal(serializeNoteElement(root6), "");
});
