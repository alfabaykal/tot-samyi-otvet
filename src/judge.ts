import { SALON } from "./scenario.ts";
import type { Turn } from "./validate.ts";

const ENDPOINT = "https://api.typesafe.ai/v1/systemone";
const MODEL = "jev-latest";

export class JudgeFailed extends Error {}

type Question =
  | { type: "noul"; instructions: string; criteria?: { true: string; false: string } }
  | { type: "score"; instructions: string; criteria: string[] }
  | { type: "choice"; instructions: string; criteria: Record<string, string> };

type Answer =
  | { type: "noul"; noul: number }
  | { type: "score"; score: number }
  | { type: "choice"; choice: string; confidence: number };

async function ask<K extends string>(
  apiKey: string,
  state: unknown,
  questions: Record<K, Question>,
  signal?: AbortSignal,
): Promise<Record<K, Answer>> {
  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({ model: MODEL, state, questions }),
    signal,
  });
  if (!response.ok) throw new JudgeFailed(`TypeSafe ответил ${response.status}`);
  const data = (await response.json()) as { answers?: Record<string, Answer> };
  const answers = data.answers ?? {};
  for (const id of Object.keys(questions)) {
    if (!(id in answers)) throw new JudgeFailed(`TypeSafe не вернул ответ «${id}»`);
  }
  return answers as Record<K, Answer>;
}

function noul(answer: Answer): number {
  if (answer.type !== "noul") throw new JudgeFailed("ждали noul");
  return answer.noul;
}

function score(answer: Answer, levels: number): number {
  if (answer.type !== "score") throw new JudgeFailed("ждали score");
  return answer.score / (levels - 1);
}

function choice<K extends string>(answer: Answer, options: Record<K, string>): { value: K; confidence: number } {
  if (answer.type !== "choice" || !(answer.choice in options)) throw new JudgeFailed("ждали choice");
  return { value: answer.choice as K, confidence: answer.confidence };
}

const BOOKING_LEVELS = [
  "The reply would push the client away: it is rude, ignores what the client asked, or gives wrong information",
  "The reply is formal or incomplete; the client would likely go and compare other salons",
  "The reply answers the question but gives the client no reason and no easy way to book",
  "The reply answers clearly and invites the client to book; the client would probably keep talking",
  "The reply answers fully, deals with the client's doubt or hurry, and offers a specific time; the client would very likely book",
];

const WARMTH_LEVELS = [
  "Cold, irritated or dismissive",
  "Dry and formal, like a template",
  "Polite and friendly",
  "Warm and personal: uses the client's situation, sounds like a person who cares",
];

const DRAFT_QUESTIONS = {
  booking: {
    type: "score",
    instructions:
      "The salon administrator is about to send `draft_reply` as the next message in `conversation`. How likely is the client to book an appointment after reading it?",
    criteria: BOOKING_LEVELS,
  },
  warmth: {
    type: "score",
    instructions: "What is the tone of `draft_reply` towards the client?",
    criteria: WARMTH_LEVELS,
  },
  answers: {
    type: "noul",
    instructions:
      "Does `draft_reply` directly address the client's most recent question, request or complaint in `conversation`?",
  },
  price: {
    type: "noul",
    instructions: "Does `draft_reply` state a specific price in rubles?",
  },
  slot: {
    type: "noul",
    instructions: "Does `draft_reply` offer the client at least one specific day and time for a visit?",
  },
  next_step: {
    type: "noul",
    instructions:
      "Does `draft_reply` end with a question or a clear next step that makes it easy for the client to answer?",
  },
  extra: {
    type: "noul",
    instructions:
      "Does `draft_reply` suggest an additional service or benefit beyond what the client asked about?",
  },
  accurate: {
    type: "noul",
    instructions:
      "Is every price, service and appointment time mentioned in `draft_reply` consistent with `salon.price_list` and `salon.free_slots`?",
    criteria: {
      true: "The reply mentions no prices, services or times, or all the ones it mentions match the salon data",
      false: "The reply names a price, service or time that contradicts the salon data or is missing from it",
    },
  },
} satisfies Record<string, Question>;

export interface DraftJudgment {
  /** 0..1, вероятность записи после этого ответа. */
  booking: number;
  /** 0..1, от холодного к тёплому тону. */
  warmth: number;
  /** Вероятности «да» по каждой проверке. */
  checks: Record<"answers" | "price" | "slot" | "next_step" | "extra" | "accurate", number>;
}

export async function judgeDraft(
  apiKey: string,
  history: Turn[],
  draft: string,
  signal?: AbortSignal,
): Promise<DraftJudgment> {
  const a = await ask(apiKey, { salon: SALON, conversation: history, draft_reply: draft }, DRAFT_QUESTIONS, signal);
  return {
    booking: score(a.booking, BOOKING_LEVELS.length),
    warmth: score(a.warmth, WARMTH_LEVELS.length),
    checks: {
      answers: noul(a.answers),
      price: noul(a.price),
      slot: noul(a.slot),
      next_step: noul(a.next_step),
      extra: noul(a.extra),
      accurate: noul(a.accurate),
    },
  };
}

const MOODS = {
  calm: "Neutral and businesslike: asks a plain question with no visible emotion",
  hurried: "In a hurry: wants a fast, concrete answer and has little patience",
  doubtful: "Hesitating: compares options, questions the price or the value, is not convinced yet",
  upset: "Disappointed or hurt by something the salon did, but still talking politely",
  annoyed: "Irritated or angry with the administrator's replies",
  ready: "Convinced and ready to come: accepts a time or asks for practical details of the visit",
};

const TRUST_LEVELS = [
  "Distrusts the salon or expects to be let down",
  "Wary: needs to be convinced",
  "Neutral: no opinion yet",
  "Open and positive towards the salon",
];

const IRRITATION_LEVELS = [
  "Not irritated at all",
  "Slightly impatient or dry",
  "Clearly displeased",
  "Angry or about to leave",
];

const URGENCY_LEVELS = [
  "No hurry: is only gathering information",
  "Wants to come some time this week",
  "Needs it within a day or two",
  "Needs it today or right now",
];

const CLIENT_QUESTIONS = {
  booked: {
    type: "noul",
    instructions: "By the end of `conversation`, has the client agreed to come for an appointment?",
    criteria: {
      true: "The client accepted a proposed time, named a time she will come at, or confirmed a booking the administrator made",
      false: "The client is still asking questions, hesitating, bargaining, or has declined",
    },
  },
  left: {
    type: "noul",
    instructions:
      "In the last message of `conversation`, has the client ended the conversation without booking: said she will think about it, will go elsewhere, or is no longer interested?",
  },
  mood: {
    type: "choice",
    instructions: "What is the client's state of mind in her most recent message in `conversation`?",
    criteria: MOODS,
  },
  trust: {
    type: "score",
    instructions: "How much does the client trust the salon at this point of `conversation`?",
    criteria: TRUST_LEVELS,
  },
  irritation: {
    type: "score",
    instructions: "How irritated is the client in her most recent message in `conversation`?",
    criteria: IRRITATION_LEVELS,
  },
  urgency: {
    type: "score",
    instructions: "How urgently does the client need the service, judging by `conversation`?",
    criteria: URGENCY_LEVELS,
  },
} satisfies Record<string, Question>;

export type Approach = "specifics" | "value" | "empathy" | "close";

/** Правило выбора подхода. Jev даёт наблюдения, решение остаётся в коде. */
export function approachFor(mood: keyof typeof MOODS, urgency: number): Approach {
  if (mood === "ready") return "close";
  if (mood === "upset" || mood === "annoyed") return "empathy";
  if (mood === "hurried" || urgency >= 0.7) return "specifics";
  if (mood === "doubtful") return "value";
  return "specifics";
}

export interface ClientRead {
  booked: number;
  left: number;
  mood: keyof typeof MOODS;
  /** 0..1, насколько Jev уверен в выбранном настроении. */
  moodConfidence: number;
  /** Какой подход сработает в следующем ответе. Выводится кодом из настроения и спешки. */
  approach: Approach;
  /** Шкалы 0..1. */
  trust: number;
  irritation: number;
  urgency: number;
}

/** Состояние клиентки после её последней реплики: исход диалога и то, что она сейчас чувствует. */
export async function readClient(apiKey: string, history: Turn[], signal?: AbortSignal): Promise<ClientRead> {
  const a = await ask(apiKey, { conversation: history }, CLIENT_QUESTIONS, signal);
  const mood = choice(a.mood, MOODS);
  const urgency = score(a.urgency, URGENCY_LEVELS.length);
  return {
    booked: noul(a.booked),
    left: noul(a.left),
    mood: mood.value,
    moodConfidence: mood.confidence,
    approach: approachFor(mood.value, urgency),
    trust: score(a.trust, TRUST_LEVELS.length),
    irritation: score(a.irritation, IRRITATION_LEVELS.length),
    urgency,
  };
}
