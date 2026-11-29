import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeUsername } from "./username.ts";
import { toCsv } from "./csv.ts";

test("normalizeUsername accepts handles and URLs", () => {
  assert.equal(normalizeUsername("@Demo_Brand"), "demo_brand");
  assert.equal(normalizeUsername("https://www.threads.net/@zuck"), "zuck");
  assert.equal(normalizeUsername("https://www.threads.com/@some.one/post/ABC"), "some.one");
});

test("normalizeUsername rejects invalid input", () => {
  assert.equal(normalizeUsername("hello world!"), null);
  assert.equal(normalizeUsername(""), null);
  assert.equal(normalizeUsername("a".repeat(31)), null);
});

test("toCsv escapes commas, quotes and newlines", () => {
  const csv = toCsv([{ a: 'x,"y"', b: "line1\nline2", c: null }], ["a", "b", "c"]);
  assert.equal(csv, 'a,b,c\r\n"x,""y""","line1\nline2",\r\n');
});
