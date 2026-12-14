import assert from "node:assert/strict";
import { test } from "node:test";
import { BadInput, parseFreeDialog } from "../src/validate.ts";

const client = (text: string) => ({ from: "client", text });
const admin = (text: string) => ({ from: "admin", text });

test("принимает диалог, который начинает и заканчивает клиент", () => {
  const turns = parseFreeDialog({ history: [client("Здравствуйте"), admin("Добрый день"), client(" Сколько стоит стрижка? ")] });
  assert.equal(turns.length, 3);
  assert.equal(turns[2].text, "Сколько стоит стрижка?");
});

test("отклоняет диалог, который заканчивает администратор", () => {
  assert.throws(() => parseFreeDialog({ history: [client("Здравствуйте"), admin("Добрый день")] }), BadInput);
});

test("отклоняет две реплики клиента подряд", () => {
  assert.throws(() => parseFreeDialog({ history: [client("Здравствуйте"), client("Ау")] }), BadInput);
});

test("отклоняет диалог, который начинает администратор", () => {
  assert.throws(() => parseFreeDialog({ history: [admin("Добрый день"), client("Здравствуйте")] }), BadInput);
});

test("отклоняет пустую историю и не-объект", () => {
  assert.throws(() => parseFreeDialog({ history: [] }), BadInput);
  assert.throws(() => parseFreeDialog(null), BadInput);
});
