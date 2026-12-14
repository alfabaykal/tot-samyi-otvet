export type Mood = "calm" | "hurried" | "doubtful" | "upset" | "annoyed" | "ready";
export type Approach = "specifics" | "value" | "empathy" | "close";
export type CheckKey = "answers" | "price" | "slot" | "next_step" | "extra" | "accurate";

export interface Judgment {
  booking: number;
  warmth: number;
  checks: Record<CheckKey, number>;
}

export interface ClientRead {
  mood: Mood;
  approach: Approach;
  trust: number;
  irritation: number;
  urgency: number;
}

export interface Scenario {
  id: string;
  clientName: string;
  clientDative: string;
  title: string;
  won: string;
  lost: string;
  opener: string;
}

export interface Config {
  salon: { price_list: { service: string; price_rub: number }[]; free_slots: string[] };
  maxAdminTurns: number;
  scenarios: Scenario[];
}

export interface Turn {
  from: "client" | "admin";
  text: string;
}

export type Outcome = "booked" | "left" | "open";

async function call<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    method: body ? "POST" : "GET",
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Сервер не ответил. Отправьте ещё раз.");
  return data as T;
}

export const api = {
  config: () => call<Config>("/api/scenarios"),
  judge: (scenario: string, history: Turn[], draft: string, signal?: AbortSignal) =>
    call<Judgment>("/api/judge", { scenario, history, draft }, signal),
  read: (scenario: string, history: Turn[], signal?: AbortSignal) =>
    call<ClientRead>("/api/read", { scenario, history }, signal),
  reply: (scenario: string, history: Turn[]) =>
    call<{ text: string; result: Outcome; read: ClientRead }>("/api/reply", { scenario, history }),
  rewrite: (scenario: string, history: Turn[], draft: string) =>
    call<{ text: string }>("/api/rewrite", { scenario, history, draft }),
  auto: (history: Turn[]) => call<{ text: string; read: ClientRead; judgment: Judgment }>("/api/auto", { history }),
};
