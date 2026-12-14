import { findScenario, type Scenario } from "./scenario.ts";

export interface Turn {
  from: "client" | "admin";
  text: string;
}

export const MAX_TURNS = 16;
export const MAX_TEXT = 600;

export class BadInput extends Error {}

function text(value: unknown, field: string, allowEmpty = false): string {
  if (typeof value !== "string") throw new BadInput(`${field}: нужна строка`);
  const trimmed = value.trim();
  if (!allowEmpty && trimmed.length === 0) throw new BadInput(`${field}: пусто`);
  if (trimmed.length > MAX_TEXT) throw new BadInput(`${field}: длиннее ${MAX_TEXT} символов`);
  return trimmed;
}

function history(value: unknown): Turn[] {
  if (!Array.isArray(value)) throw new BadInput("history: нужен массив");
  if (value.length === 0 || value.length > MAX_TURNS) throw new BadInput("history: неверная длина");
  return value.map((item, i) => {
    if (typeof item !== "object" || item === null) throw new BadInput(`history[${i}]: нужен объект`);
    const { from, text: t } = item as Record<string, unknown>;
    if (from !== "client" && from !== "admin") throw new BadInput(`history[${i}].from: client или admin`);
    return { from, text: text(t, `history[${i}].text`) };
  });
}

/**
 * Свободный диалог: человек пишет за клиента, помощник отвечает за администратора.
 * Реплики чередуются, первая и последняя принадлежат клиенту.
 */
export function parseFreeDialog(body: unknown): Turn[] {
  if (typeof body !== "object" || body === null) throw new BadInput("нужен JSON-объект");
  const turns = history((body as Record<string, unknown>).history);
  turns.forEach((turn, i) => {
    const expected = i % 2 === 0 ? "client" : "admin";
    if (turn.from !== expected) throw new BadInput(`history[${i}].from: ждали ${expected}`);
  });
  if (turns[turns.length - 1].from !== "client") throw new BadInput("history: последней должна быть реплика клиента");
  return turns;
}

export interface Parsed {
  scenario: Scenario;
  history: Turn[];
  draft: string;
}

/** Разбирает тело запроса. Диалог всегда начинается с реплики клиентки из сценария. */
export function parseBody(body: unknown, opts: { draft: "required" | "optional" | "none" }): Parsed {
  if (typeof body !== "object" || body === null) throw new BadInput("нужен JSON-объект");
  const raw = body as Record<string, unknown>;
  const scenario = findScenario(raw.scenario);
  if (!scenario) throw new BadInput("scenario: неизвестный сценарий");
  const turns = history(raw.history);
  if (turns[0].from !== "client" || turns[0].text !== scenario.opener) {
    throw new BadInput("history: диалог должен начинаться с первой реплики сценария");
  }
  const draft = opts.draft === "none" ? "" : text(raw.draft ?? "", "draft", opts.draft === "optional");
  return { scenario, history: turns, draft };
}
