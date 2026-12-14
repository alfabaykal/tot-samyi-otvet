import assert from "node:assert/strict";
import { test } from "node:test";
import { approachFor } from "../src/judge.ts";

test("готовой клиентке подтверждаем запись", () => {
  assert.equal(approachFor("ready", 1), "close");
});

test("расстроенной и раздражённой сначала сочувствуем, даже если она спешит", () => {
  assert.equal(approachFor("upset", 0.9), "empathy");
  assert.equal(approachFor("annoyed", 0), "empathy");
});

test("спешащей даём цену и время", () => {
  assert.equal(approachFor("hurried", 0.2), "specifics");
  assert.equal(approachFor("calm", 0.9), "specifics");
  assert.equal(approachFor("doubtful", 0.9), "specifics");
});

test("сомневающейся без спешки объясняем ценность", () => {
  assert.equal(approachFor("doubtful", 0.1), "value");
});

test("спокойной отвечаем по делу", () => {
  assert.equal(approachFor("calm", 0.1), "specifics");
});
