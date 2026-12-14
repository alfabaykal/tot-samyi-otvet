import type { Approach, CheckKey, Judgment, Mood } from "./api.ts";

export const pct = (value: number) => Math.round(value * 100);
export const rub = (value: number) => `${value.toLocaleString("ru-RU")} ₽`;

export type Level = "on" | "mid" | "off";
export const level = (value: number): Level => (value >= 0.65 ? "on" : value >= 0.35 ? "mid" : "off");

export const CHECKS: { key: CheckKey | "warmth"; label: string }[] = [
  { key: "answers", label: "Ответили на вопрос" },
  { key: "price", label: "Назвали цену" },
  { key: "slot", label: "Предложили время" },
  { key: "next_step", label: "Спросили в конце" },
  { key: "extra", label: "Предложили больше" },
  { key: "warmth", label: "Тёплый тон" },
];

export const checkValue = (j: Judgment, key: CheckKey | "warmth") => (key === "warmth" ? j.warmth : j.checks[key]);

/** Одна подсказка: самое слабое место черновика. Порядок задаёт приоритет. */
export function hintFor(j: Judgment): string {
  const c = j.checks;
  if (c.accurate < 0.4) return "Сверьтесь с прайсом: там другая цена или время.";
  if (c.answers < 0.5) return "Вы не ответили на её вопрос.";
  if (j.warmth < 0.4) return "Сухо. Добавьте пару тёплых слов.";
  if (c.slot < 0.5) return "Предложите время из свободных.";
  if (c.next_step < 0.5) return "Закончите вопросом, ей будет проще ответить.";
  if (j.booking < 0.7) return "Она сомневается. Ответьте на её сомнение.";
  if (c.extra < 0.5) return "Хороший ответ. К услуге можно предложить что-то ещё.";
  return "Хороший ответ, отправляйте.";
}

export const MOOD_NAMES: Record<Mood, string> = {
  calm: "спокойна",
  hurried: "торопится",
  doubtful: "сомневается",
  upset: "расстроена",
  annoyed: "раздражена",
  ready: "готова прийти",
};

/** Режим «вы клиент»: настроение читается у того, кто печатает. */
export const OWN_MOOD_NAMES: Record<Mood, string> = {
  calm: "спокойны",
  hurried: "торопитесь",
  doubtful: "сомневаетесь",
  upset: "расстроены",
  annoyed: "раздражены",
  ready: "готовы прийти",
};

export const APPROACH_TIPS: Record<Approach, string> = {
  specifics: "Сразу назовите цену и время.",
  value: "Объясните, за что такая цена.",
  empathy: "Сначала признайте проблему.",
  close: "Подтвердите запись.",
};

export const AUTO_TIPS: Record<Approach, string> = {
  specifics: "Помощник сразу назвал цену и время.",
  value: "Помощник объяснил, что входит в цену.",
  empathy: "Помощник начал с извинения.",
  close: "Помощник подтвердил запись.",
};

/** Что не получилось в отправленном ответе: для разбора в итоге диалога. */
export const MISSED: Partial<Record<CheckKey, string>> = {
  answers: "не ответили на вопрос",
  slot: "не предложили время",
  next_step: "не задали вопрос в конце",
  accurate: "не сошлось с прайсом",
};
