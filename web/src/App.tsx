import { type CSSProperties, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { GlassButton, GlassTabs } from "@/components/liquid-glass";
import {
  GlassDialog,
  GlassDialogClose,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogTitle,
} from "@/components/liquid-glass/glass-dialog";
import { api, type ClientRead, type Config, type Judgment, type Scenario, type Turn } from "./api.ts";
import {
  APPROACH_TIPS,
  AUTO_TIPS,
  CHECKS,
  MISSED,
  MOOD_NAMES,
  OWN_MOOD_NAMES,
  checkValue,
  hintFor,
  level,
  pct,
  rub,
} from "./text.ts";

/** Кого играет человек у экрана. */
type Mode = "admin" | "client";

interface Message extends Turn {
  /** Оценка ответа администратора: человека или помощника. */
  judgment?: Judgment;
}

interface Reading {
  now: ClientRead;
  /** Предыдущее состояние, чтобы показать сдвиг после ответа. */
  before: ClientRead | null;
}

/** Пауза после последней клавиши перед запросом оценки. */
const JUDGE_DELAY_MS = 160;
/** Сервер принимает до 16 реплик в диалоге. */
const MAX_HISTORY = 16;

const toHistory = (messages: Message[]): Turn[] => messages.map(({ from, text }) => ({ from, text }));
const message = (error: unknown) => (error instanceof Error ? error.message : "Сервер не ответил. Отправьте ещё раз.");

export function App() {
  const [config, setConfig] = useState<Config | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    api.config().then(
      (loaded) => alive && setConfig(loaded),
      (failure) => alive && setError(message(failure)),
    );
    return () => {
      alive = false;
    };
  }, []);

  if (!config) return <p className="boot" role={error ? "alert" : "status"}>{error || "Загружаю…"}</p>;
  return <Desk config={config} />;
}

function Desk({ config }: { config: Config }) {
  const { scenarios, salon, maxAdminTurns } = config;
  const [mode, setMode] = useState<Mode>("admin");
  const [scenario, setScenario] = useState<Scenario>(scenarios[0]);
  /** Номер запуска диалога: по нему отбрасываются ответы сервера, пришедшие после сброса. */
  const [run, setRun] = useState(0);
  const runRef = useRef(0);

  const [messages, setMessages] = useState<Message[]>([{ from: "client", text: scenarios[0].opener }]);
  const [draft, setDraft] = useState("");
  const [judged, setJudged] = useState<{ text: string; judgment: Judgment } | null>(null);
  const [reading, setReading] = useState<Reading | null>(null);
  const [busy, setBusy] = useState(false);
  const [typing, setTyping] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [ended, setEnded] = useState(false);
  const [outcome, setOutcome] = useState<"booked" | "left" | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [delta, setDelta] = useState<number | null>(null);
  const [shareLabel, setShareLabel] = useState("Переслать");

  const draftRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLOListElement>(null);

  const admin = mode === "admin";
  const text = draft.trim();

  function start(nextMode: Mode, nextScenario: Scenario) {
    runRef.current += 1;
    setRun(runRef.current);
    setMode(nextMode);
    setScenario(nextScenario);
    setMessages(nextMode === "admin" ? [{ from: "client", text: nextScenario.opener }] : []);
    setDraft("");
    setJudged(null);
    setReading(null);
    setBusy(false);
    setTyping(false);
    setSuggesting(false);
    setEnded(false);
    setOutcome(null);
    setDialogOpen(false);
    setStatus("");
    setError("");
    setDelta(null);
    setShareLabel("Переслать");
    draftRef.current?.focus({ preventScroll: true });
  }

  // Состояние клиентки по её первой реплике. Если человек успел ответить, оставляем более свежее.
  useEffect(() => {
    if (!admin) return;
    const control = new AbortController();
    api.read(scenario.id, [{ from: "client", text: scenario.opener }], control.signal).then(
      (now) => setReading((current) => current ?? { now, before: null }),
      (failure) => failure.name !== "AbortError" && setError(message(failure)),
    );
    return () => control.abort();
  }, [admin, scenario, run]);

  // Оценка черновика, пока администратор печатает.
  const judgedText = judged?.text;
  useEffect(() => {
    if (!admin || !text || busy || ended || judgedText === text) return;
    const control = new AbortController();
    const timer = setTimeout(() => {
      api.judge(scenario.id, toHistory(messages), text, control.signal).then(
        (judgment) => {
          setJudged({ text, judgment });
          setError("");
        },
        (failure) => failure.name !== "AbortError" && setError(message(failure)),
      );
    }, JUDGE_DELAY_MS);
    return () => {
      clearTimeout(timer);
      control.abort();
    };
  }, [admin, text, busy, ended, judgedText, scenario, messages]);

  // Новая реплика прокручивает переписку вниз; плавность задаёт CSS.
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length, typing]);

  async function sendAsAdmin() {
    const current = runRef.current;
    setBusy(true);
    setError("");
    setDelta(null);

    let judgment = judged?.text === text ? judged.judgment : null;
    if (!judgment) {
      try {
        judgment = await api.judge(scenario.id, toHistory(messages), text);
      } catch (failure) {
        if (runRef.current !== current) return;
        setError(message(failure));
        setBusy(false);
        return;
      }
      if (runRef.current !== current) return;
    }

    const sent: Message[] = [...messages, { from: "admin", text, judgment }];
    setMessages(sent);
    setDraft("");
    setJudged(null);
    setTyping(true);
    try {
      const reply = await api.reply(scenario.id, toHistory(sent));
      if (runRef.current !== current) return;
      setMessages([...sent, { from: "client", text: reply.text }]);
      setReading((previous) => ({ now: reply.read, before: previous?.now ?? null }));
      setStatus(`${scenario.clientName} ждёт ответа.`);
      if (reply.result !== "open") {
        setOutcome(reply.result);
        setEnded(true);
        setDialogOpen(true);
      }
    } catch (failure) {
      if (runRef.current !== current) return;
      // Ответ клиентки не пришёл: возвращаем черновик, чтобы его можно было отправить снова.
      setMessages(messages);
      setDraft(text);
      setError(message(failure));
    }
    setTyping(false);
    setBusy(false);
  }

  async function sendAsClient() {
    const current = runRef.current;
    setBusy(true);
    setError("");
    const sent: Message[] = [...messages, { from: "client", text }];
    setMessages(sent);
    setDraft("");
    setTyping(true);
    try {
      const reply = await api.auto(toHistory(sent));
      if (runRef.current !== current) return;
      setMessages([...sent, { from: "admin", text: reply.text, judgment: reply.judgment }]);
      setReading((previous) => ({ now: reply.read, before: previous?.now ?? null }));
      if (sent.length + 1 >= MAX_HISTORY) {
        setEnded(true);
        setStatus("Диалог дошёл до предела длины.");
      } else {
        setStatus(`Jev проверил ответ помощника: запись ${pct(reply.judgment.booking)}%.`);
      }
    } catch (failure) {
      if (runRef.current !== current) return;
      setMessages(messages);
      setDraft(text);
      setError(message(failure));
    }
    setTyping(false);
    setBusy(false);
  }

  function send() {
    if (!text || busy || ended) return;
    if (admin) void sendAsAdmin();
    else void sendAsClient();
  }

  async function suggest() {
    if (busy || ended) return;
    const current = runRef.current;
    const before = judged?.text === text ? judged.judgment.booking : null;
    setBusy(true);
    setSuggesting(true);
    setError("");
    try {
      const history = toHistory(messages);
      const rewritten = (await api.rewrite(scenario.id, history, text)).text.trim();
      const judgment = await api.judge(scenario.id, history, rewritten);
      if (runRef.current !== current) return;
      setDraft(rewritten);
      setJudged({ text: rewritten, judgment });
      setDelta(before === null ? null : pct(judgment.booking) - pct(before));
    } catch (failure) {
      if (runRef.current !== current) return;
      setError(message(failure));
    }
    setSuggesting(false);
    setBusy(false);
    draftRef.current?.focus({ preventScroll: true });
  }

  async function share() {
    const url = location.origin;
    const pitch = "Клиентка пишет в салон, вы отвечаете. До отправки видно, запишется ли она.";
    if (navigator.share) {
      try {
        await navigator.share({ title: "Тот самый ответ", text: pitch, url });
      } catch (failure) {
        if ((failure as Error).name !== "AbortError") throw failure;
      }
      return;
    }
    try {
      await navigator.clipboard.writeText(`${pitch} ${url}`);
      setShareLabel("Ссылка скопирована");
    } catch {
      setShareLabel(url);
    }
  }

  function onDraftKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send();
    }
  }

  // В режиме администратора шкала следует за черновиком, в режиме клиента показывает последний ответ помощника.
  const lastReply = messages.findLast((item) => item.judgment)?.judgment ?? null;
  const shown = admin ? (judged && judged.text === text ? judged.judgment : null) : lastReply;
  const idle = admin
    ? `Ответьте ${scenario.clientDative}. Шкала покажет, запишется ли она.`
    : "Напишите в салон как клиент. Помощник ответит сам.";
  const hint = admin && shown ? hintFor(shown) : status || idle;
  const sentCount = messages.filter((item) => item.from === "admin").length;
  const nextScenario = scenarios[(scenarios.indexOf(scenario) + 1) % scenarios.length];
  const booked = outcome === "booked";

  return (
    <div className="app">
      <header className="top">
        <h1 className="brand">Тот самый ответ</h1>
        <GlassTabs
          aria-label="Кого вы играете"
          value={mode}
          onValueChange={(value) => start(value as Mode, scenario)}
          options={[
            { value: "admin", label: "Вы администратор" },
            { value: "client", label: "Вы клиент" },
          ]}
        />
      </header>

      <main className="stage">
        <section className="chat" aria-label="Переписка">
          <div className="chat-head">
            {admin ? (
              <>
                <GlassTabs
                  aria-label="Клиентка"
                  value={scenario.id}
                  onValueChange={(value) => start("admin", scenarios.find((item) => item.id === value) ?? scenario)}
                  options={scenarios.map((item) => ({ value: item.id, label: item.clientName }))}
                />
                <p className="chat-sub">
                  {scenario.title} · пишет в «Лён»
                  {sentCount > 0 && <span className="turns">{`ответ ${sentCount} из ${maxAdminTurns}`}</span>}
                </p>
              </>
            ) : (
              <p className="chat-sub">Вы пишете в «Лён» как клиент. За администратора отвечает помощник.</p>
            )}
          </div>

          {reading && <ReadPanel reading={reading} name={admin ? scenario.clientName : null} />}

          <ol className="messages" ref={listRef} aria-live="polite">
            {messages.map((item, index) => {
              const mine = item.from === (admin ? "admin" : "client");
              return (
                <li key={index} className={mine ? "msg msg-mine" : "msg msg-theirs"}>
                  <p>{item.text}</p>
                  {item.judgment && (
                    <span className="msg-meta" data-level={level(item.judgment.booking)} title="Вероятность записи после этого ответа">
                      {pct(item.judgment.booking)}%
                    </span>
                  )}
                </li>
              );
            })}
            {typing && (
              <li className="msg msg-theirs msg-typing" aria-label="Собеседник печатает">
                <p>
                  <i />
                  <i />
                  <i />
                </p>
              </li>
            )}
          </ol>
        </section>

        <aside className="panel" aria-label="Оценка ответа">
          <div className="gauge">
            <Dial value={shown?.booking ?? null} />
            <p className="hint" aria-live="polite">
              {hint}
            </p>
          </div>
          <ul className="checks">
            {CHECKS.map(({ key, label }) => {
              const value = shown ? checkValue(shown, key) : 0;
              return (
                <li key={key} data-level={shown ? level(value) : "off"} style={{ "--v": value } as CSSProperties}>
                  <span>{label}</span>
                  {/* Состояние метки словами: цвет читают не все. */}
                  <span className="sr-only">{!shown ? "нет оценки" : level(value) === "on" ? "да" : level(value) === "mid" ? "частично" : "нет"}</span>
                  <i />
                </li>
              );
            })}
          </ul>
          {shown && shown.checks.accurate < 0.4 && (
            <p className="alarm" role="alert">
              В прайсе другая цена, услуга или время
            </p>
          )}
          <details className="facts">
            <summary>Прайс и свободное время</summary>
            <ul>
              {salon.price_list.map(({ service, price_rub }) => (
                <li key={service}>
                  <span>{service}</span>
                  <b>{rub(price_rub)}</b>
                </li>
              ))}
            </ul>
            <p>Свободно: {salon.free_slots.join(", ")}.</p>
          </details>
        </aside>

        <form
          className="composer"
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
        >
          <label className="sr-only" htmlFor="draft">
            {admin ? "Ваш ответ клиентке" : "Ваше сообщение в салон"}
          </label>
          <textarea
            id="draft"
            ref={draftRef}
            rows={2}
            maxLength={600}
            value={draft}
            disabled={ended}
            placeholder={admin ? `Напишите ${scenario.clientDative}` : "Спросите цену, попроситесь на сегодня, пожалуйтесь"}
            onChange={(event) => {
              setDraft(event.target.value);
              setDelta(null);
            }}
            onKeyDown={onDraftKey}
          />
          <div className="actions">
            {ended ? (
              <GlassButton type="button" size="lg" material="tinted" className="btn-main" onClick={() => start(mode, scenario)}>
                Начать заново
              </GlassButton>
            ) : (
              <>
                {admin && (
                  <GlassButton type="button" size="lg" material="tinted" className="btn-quiet" disabled={busy} onClick={suggest}>
                    {suggesting ? "Подсказываю…" : "Подсказать"}
                  </GlassButton>
                )}
                {delta !== null && (
                  <span className="delta" data-sign={delta >= 0 ? "up" : "down"}>
                    {delta === 0 ? "без изменений" : `${delta > 0 ? "+" : ""}${delta}% к записи`}
                  </span>
                )}
                <GlassButton type="submit" size="lg" material="tinted" className="btn-main" disabled={busy || !text}>
                  Отправить
                </GlassButton>
              </>
            )}
          </div>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </form>
      </main>

      <GlassDialog open={dialogOpen} onOpenChange={(open) => setDialogOpen(open)}>
        <GlassDialogContent>
          <GlassDialogTitle>{booked ? `${scenario.clientName} придёт` : `${scenario.clientName} не придёт`}</GlassDialogTitle>
          <GlassDialogDescription>{booked ? scenario.won : scenario.lost}</GlassDialogDescription>
          <ul className="recap">
            {messages
              .filter((item) => item.from === "admin" && item.judgment)
              .map((item, index) => {
                const judgment = item.judgment!;
                const missed = Object.entries(MISSED)
                  .filter(([key]) => judgment.checks[key as keyof Judgment["checks"]] < 0.4)
                  .map(([, name]) => name);
                return (
                  <li key={index}>
                    <b data-level={level(judgment.booking)}>{pct(judgment.booking)}%</b>
                    <span>{item.text}</span>
                    {missed.length > 0 && <em>{missed.join(", ")}</em>}
                  </li>
                );
              })}
          </ul>
          <GlassDialogFooter>
            <GlassDialogClose onClick={() => start("admin", nextScenario)}>Другая клиентка</GlassDialogClose>
            <GlassDialogClose onClick={() => void share().catch((failure) => setError(message(failure)))}>{shareLabel}</GlassDialogClose>
            <GlassDialogClose variant="solid" onClick={() => start("admin", scenario)}>
              Ещё раз
            </GlassDialogClose>
          </GlassDialogFooter>
        </GlassDialogContent>
      </GlassDialog>
    </div>
  );
}

/** Кольцевая шкала вероятности записи. */
function Dial({ value }: { value: number | null }) {
  const percent = value === null ? 0 : pct(value);
  return (
    <div
      className="dial"
      role="meter"
      aria-label="Вероятность записи"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      aria-valuetext={value === null ? "нет оценки" : `${percent}%`}
      data-level={value === null ? "" : level(value)}
    >
      <svg viewBox="0 0 40 40" aria-hidden="true">
        <circle className="dial-track" cx="20" cy="20" r="17" pathLength={100} />
        {/* Без оценки дугу не рисуем: скруглённый конец оставил бы точку. */}
        {value !== null && (
          <circle className="dial-fill" cx="20" cy="20" r="17" pathLength={100} strokeDasharray="100" strokeDashoffset={100 - percent} />
        )}
      </svg>
      <b>{value === null ? "—" : `${percent}%`}</b>
      <span>запись</span>
    </div>
  );
}

const READ_BARS = [
  { key: "trust", label: "доверие" },
  { key: "irritation", label: "раздражение" },
  { key: "urgency", label: "спешка" },
] as const;

/** Состояние клиентки по оценке Jev и то, как оно сдвинулось после ответа. */
function ReadPanel({ reading, name }: { reading: Reading; name: string | null }) {
  const { now, before } = reading;
  return (
    <div className="read" aria-live="polite">
      <p className="read-line">
        <b data-mood={now.mood}>{name ? `${name} ${MOOD_NAMES[now.mood]}` : `Jev считает, что вы ${OWN_MOOD_NAMES[now.mood]}`}</b>
        <span>{(name ? APPROACH_TIPS : AUTO_TIPS)[now.approach]}</span>
      </p>
      <ul className="read-bars">
        {READ_BARS.map(({ key, label }) => {
          const diff = before ? pct(now[key]) - pct(before[key]) : 0;
          // Рост доверия хорош, рост раздражения плох; спешка нейтральна.
          const sign = key === "urgency" ? undefined : diff > 0 === (key === "trust") ? "up" : "down";
          return (
            <li key={key} data-read={key} style={{ "--v": now[key] } as CSSProperties}>
              <span>{label}</span>
              <em data-sign={sign}>{Math.abs(diff) >= 5 ? `${diff > 0 ? "+" : ""}${diff}` : ""}</em>
              <i />
            </li>
          );
        })}
      </ul>
    </div>
  );
}
