import { test } from "node:test";
import assert from "node:assert/strict";
import { bandTakeaway, bestBand, median, timeBands, weekdayMedians, type TimedPost } from "./timing.ts";

// 2026-12-07 is a Monday; Taipei = UTC+8
const post = (utc: string, likes: number): TimedPost => ({ published_at: utc, likes, replies: 0, reposts: 0, quotes: 0 });

test("median", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.equal(median([]), null);
});

test("one viral post cannot make a band the best", () => {
  const posts = [
    // 20:xx Taipei: four ordinary posts + one viral
    post("2026-12-07T12:10:00Z", 239), post("2026-12-07T12:20:00Z", 267), post("2026-12-07T12:30:00Z", 411),
    post("2026-12-07T12:40:00Z", 458), post("2026-12-07T12:50:00Z", 6165),
    // 09:xx Taipei: steadily good
    post("2026-12-08T01:00:00Z", 600), post("2026-12-08T01:10:00Z", 650), post("2026-12-08T01:20:00Z", 700),
    // 14:xx Taipei: only two posts
    post("2026-12-08T06:00:00Z", 100), post("2026-12-08T06:10:00Z", 100),
  ];
  const bands = timeBands(posts);
  const evening = bands.find((b) => b.label.startsWith("晚上"))!;
  assert.equal(evening.count, 5);
  assert.equal(evening.median, 411);
  assert.equal(bands.find((b) => b.label.startsWith("下午"))!.verdict, "樣本不足");
  assert.equal(bands.find((b) => b.label.startsWith("清晨"))!.verdict, "沒有發文");
  assert.equal(bestBand(bands)?.label, "早上 06–11");
  assert.match(bandTakeaway(bands), /早上 06–11/);
  assert.match(bandTakeaway(bands), /下午的貼文不到 3 篇/);
});

test("weekday medians use the account time zone", () => {
  const w = weekdayMedians([post("2026-12-07T17:00:00Z", 10)]); // Tue 01:00 in Taipei
  assert.equal(w[1].count, 1);
  assert.equal(w[0].count, 0);
});
