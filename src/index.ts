import { JudgeFailed, judgeDraft, readClient } from "./judge.ts";
import { LlmFailed, clientReply, rewriteDraft } from "./llm.ts";
import { SALON, SCENARIOS } from "./scenario.ts";
import { BadInput, parseBody, parseFreeDialog } from "./validate.ts";

interface Env {
  TYPESAFE_API_KEY: string;
  AI: Ai;
  ASSETS: Fetcher;
  /** Частые дешёвые запросы оценки. */
  JUDGE_LIMIT: RateLimit;
  /** Редкие дорогие запросы к LLM. */
  LLM_LIMIT: RateLimit;
}

/** Диалог заканчивается, когда Jev уверен в исходе, или после этого числа ответов администратора. */
const OUTCOME_THRESHOLD = 0.75;
const MAX_ADMIN_TURNS = 6;

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

async function limited(limit: RateLimit, request: Request): Promise<boolean> {
  const key = request.headers.get("cf-connecting-ip") ?? "unknown";
  const { success } = await limit.limit({ key });
  return !success;
}

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new BadInput("тело запроса не JSON");
  }
}

async function route(request: Request, env: Env, path: string): Promise<Response> {
  if (path === "/api/scenarios" && request.method === "GET") {
    return json({
      salon: SALON,
      maxAdminTurns: MAX_ADMIN_TURNS,
      scenarios: SCENARIOS.map(({ id, clientName, clientDative, title, won, lost, opener }) => ({
        id,
        clientName,
        clientDative,
        title,
        won,
        lost,
        opener,
      })),
    });
  }
  if (request.method !== "POST") return json({ error: "Метод не поддерживается" }, 405);

  if (path === "/api/judge") {
    if (await limited(env.JUDGE_LIMIT, request)) return json({ error: "Слишком много запросов. Подождите минуту." }, 429);
    const { history, draft } = parseBody(await readJson(request), { draft: "required" });
    const started = Date.now();
    const judgment = await judgeDraft(env.TYPESAFE_API_KEY, history, draft, request.signal);
    return json({ ...judgment, ms: Date.now() - started });
  }

  if (path === "/api/read") {
    if (await limited(env.JUDGE_LIMIT, request)) return json({ error: "Слишком много запросов. Подождите минуту." }, 429);
    const { history } = parseBody(await readJson(request), { draft: "none" });
    if (history[history.length - 1].from !== "client") throw new BadInput("history: последней должна быть реплика клиентки");
    return json(await readClient(env.TYPESAFE_API_KEY, history, request.signal));
  }

  if (path === "/api/reply") {
    if (await limited(env.LLM_LIMIT, request)) return json({ error: "Слишком много запросов. Подождите минуту." }, 429);
    const { scenario, history } = parseBody(await readJson(request), { draft: "none" });
    if (history[history.length - 1].from !== "admin") throw new BadInput("history: последним должен быть ответ администратора");
    const text = await clientReply(env.AI, scenario, history);
    const read = await readClient(env.TYPESAFE_API_KEY, [...history, { from: "client", text }]);
    const adminTurns = history.filter((turn) => turn.from === "admin").length;
    const result =
      read.booked >= OUTCOME_THRESHOLD
        ? "booked"
        : read.left >= OUTCOME_THRESHOLD || adminTurns >= MAX_ADMIN_TURNS
          ? "left"
          : "open";
    return json({ text, result, read });
  }

  if (path === "/api/auto") {
    if (await limited(env.LLM_LIMIT, request)) return json({ error: "Слишком много запросов. Подождите минуту." }, 429);
    const history = parseFreeDialog(await readJson(request));
    const read = await readClient(env.TYPESAFE_API_KEY, history, request.signal);
    const text = await rewriteDraft(env.AI, history, "", read);
    // Ответ модели проходит ту же проверку, что и черновик человека.
    const judgment = await judgeDraft(env.TYPESAFE_API_KEY, history, text, request.signal);
    return json({ text, read, judgment });
  }

  if (path === "/api/rewrite") {
    if (await limited(env.LLM_LIMIT, request)) return json({ error: "Слишком много запросов. Подождите минуту." }, 429);
    const { history, draft } = parseBody(await readJson(request), { draft: "optional" });
    if (history[history.length - 1].from !== "client") throw new BadInput("history: последней должна быть реплика клиентки");
    // Состояние клиентки считаем на сервере: значениям из браузера здесь доверять нельзя.
    const read = await readClient(env.TYPESAFE_API_KEY, history, request.signal);
    return json({ text: await rewriteDraft(env.AI, history, draft, read), read });
  }

  return json({ error: "Не найдено" }, 404);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    try {
      return await route(request, env, pathname);
    } catch (error) {
      if (error instanceof BadInput) return json({ error: error.message }, 400);
      if (error instanceof JudgeFailed || error instanceof LlmFailed) {
        console.error(error);
        return json({ error: "Модель не ответила. Повторите через пару секунд." }, 502);
      }
      throw error;
    }
  },
} satisfies ExportedHandler<Env>;
