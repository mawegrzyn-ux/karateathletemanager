import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { test, expect } from "@playwright/test";

// One word for one thing, in British spelling: see "UI convention: words" in
// CLAUDE.md. Reads the texts in the code, so that every screen is covered.

const SRC = fileURLToPath(new URL("../../src", import.meta.url));

const AMERICAN =
  /\b(colors?|enroll\w*|programs?|(kilo|centi)?meters?|cancel(ed|ing)|favorites?|centers?|license[ds]?|gray|(?!(re)?siz|priz)\w+iz(e[sd]?|ing|ations?))\b/i;
const OTHER_NAMES =
  /\b(playback|itinerary|modules?|activit(y|ies)|occurrences?|recurring|regenerate|generat(e|ing)|revoke|acting as|failed to|hide completed|training (types?|sessions?))\b/i;

// What people read: text between tags, the texts a component is given, and
// any other string that starts like a sentence. Code (class names, paths,
// keys) doesn't.
const isRead = (node: ts.Node, text: string) =>
  ts.isJsxText(node) ||
  (ts.isJsxAttribute(node.parent) &&
    /^(label|title|placeholder|what|itemLabel|aria-label)$/.test(
      node.parent.name.getText()
    )) ||
  /^[^\w/]*[A-Z]/.test(text);

function textsIn(file: string) {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true
  );
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    const text =
      ts.isJsxText(node) || ts.isStringLiteralLike(node)
        ? node.text
        : ts.isTemplateExpression(node)
          ? [node.head, ...node.templateSpans.map((s) => s.literal)]
              .map((part) => part.text)
              .join("…")
          : "";
    if (text.trim() && isRead(node, text)) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart());
      found.push(`${relative(SRC, file)}:${line + 1} ${text.replace(/\s+/g, " ").trim()}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

test("every text on screen uses the app's own words", () => {
  const files = readdirSync(SRC, { recursive: true, encoding: "utf8" });
  const texts = files
    .filter((name) => /\.tsx?$/.test(name))
    .flatMap((name) => textsIn(join(SRC, name)));
  expect(texts.length).toBeGreaterThan(800);
  const words = (entry: string) => entry.slice(entry.indexOf(" "));
  expect(
    texts.filter((t) => AMERICAN.test(words(t)) || OTHER_NAMES.test(words(t)))
  ).toEqual([]);
});
