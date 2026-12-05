"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { demoQuestion, runDemo } from "@/lib/demo";
import { runCouncil } from "@/lib/pipeline";
import { dict } from "@/lib/i18n";
import { emptySession, reduce, toMarkdown, type SessionState } from "@/lib/session";
import type { CouncilEvent, Lang, Mode } from "@/lib/types";
import { AgreementMap, CostMeter, DecisionView, Icon, RoleCard, roleName, StageBar } from "./parts";

const KEY_STORAGE = "council.openrouter.key";
const HISTORY_STORAGE = "council.history.v1";
const PREFS_STORAGE = "council.prefs.v1";

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage may be unavailable; the app still works */
  }
}

export default function CouncilApp() {
  const [lang, setLang] = useState<Lang>("ru");
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [apiKey, setApiKey] = useState("");
  const [keyDraft, setKeyDraft] = useState("");
  const [keyOpen, setKeyOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [context, setContext] = useState("");
  const [mode, setMode] = useState<Mode>("consultation");
  const [budget, setBudget] = useState(0.5);
  const [session, setSession] = useState<SessionState | null>(null);
  const [history, setHistory] = useState<SessionState[]>([]);
  const [running, setRunning] = useState(false);
  const [copied, setCopied] = useState(false);
  const [serverKey, setServerKey] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const t = dict[lang];

  useEffect(() => {
    const prefs = load<{ lang?: Lang; theme?: "dark" | "light" }>(PREFS_STORAGE, {});
    if (prefs.lang) setLang(prefs.lang);
    if (prefs.theme) setTheme(prefs.theme);
    setApiKey(load<string>(KEY_STORAGE, ""));
    setHistory(load<SessionState[]>(HISTORY_STORAGE, []));
    fetch("/api/health")
      .then((r) => r.json())
      .then((h: { serverKey?: boolean }) => setServerKey(Boolean(h.serverKey)))
      .catch(() => undefined);
  }, []);


  // Shareable links: ?demo=1&lang=en&theme=light opens straight into the demo.
  const autoDemo = useRef<Lang | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const l = params.get("lang");
    const th = params.get("theme");
    if (l === "ru" || l === "en") setLang(l);
    if (th === "dark" || th === "light") setTheme(th);
    if (params.has("demo")) autoDemo.current = l === "en" || l === "ru" ? l : (load<{ lang?: Lang }>(PREFS_STORAGE, {}).lang ?? "ru");
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.lang = lang;
    save(PREFS_STORAGE, { lang, theme });
  }, [lang, theme]);

  const persist = useCallback((finished: SessionState) => {
    if (finished.demo) return;
    setHistory((prev) => {
      const next = [finished, ...prev.filter((s) => s.id !== finished.id)].slice(0, 30);
      save(HISTORY_STORAGE, next);
      return next;
    });
  }, []);

  const run = useCallback(
    async (demo: boolean) => {
      const q = demo ? demoQuestion(lang) : question.trim();
      if (!demo && q.length < 10) return;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      let state = emptySession(q, demo ? "" : context.trim(), demo ? "consultation" : mode, lang, budget);
      setSession(state);
      setRunning(true);
      const onEvent = (event: CouncilEvent) => {
        state = reduce(state, event);
        setSession(state);
      };
      try {
        if (demo) {
          // The demo is a scripted replay and runs entirely in the browser.
          await runDemo(lang, onEvent);
        } else if (apiKey) {
          // Your own key: the whole council runs in this browser and talks to
          // OpenRouter directly. The key never touches any server of ours.
          await runCouncil({ question: q, context: state.context, mode: state.mode, budgetUsd: budget, lang }, apiKey, onEvent, controller.signal);
        } else {
          // Server key (self-hosted): stream the same events from /api/council.
          const response = await fetch("/api/council", {
            method: "POST",
            signal: controller.signal,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ question: q, context: state.context, mode: state.mode, budgetUsd: budget, lang }),
          });
          if (!response.ok || !response.body) {
            const err = await response.json().catch(() => ({ error: "network" }));
            state = { ...state, error: String(err.error ?? "network"), finished: true };
            setSession(state);
            return;
          }
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const chunks = buffer.split("\n\n");
            buffer = chunks.pop() ?? "";
            for (const chunk of chunks) {
              const line = chunk.trim();
              if (line.startsWith("data:")) onEvent(JSON.parse(line.slice(5)) as CouncilEvent);
            }
          }
        }
        persist(state);
      } catch {
        if (!controller.signal.aborted) {
          state = { ...state, error: "network", finished: true };
          setSession(state);
        }
      } finally {
        setRunning(false);
      }
    },
    [apiKey, budget, context, lang, mode, persist, question],
  );

  useEffect(() => {
    if (autoDemo.current && autoDemo.current === lang) {
      autoDemo.current = null;
      void run(true);
    }
  }, [run, lang]);

  const markdown = session ? toMarkdown(session, (id) => roleName(id, session.lang)) : "";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(markdown);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked */
    }
  };
  const download = () => {
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `decision-${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const errorText = (code: string) => (t.errors as Record<string, string>)[code] ?? code;

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <span className="logo">
            <Icon name="spark" size={20} />
          </span>
          <div>
            <strong>MY AI Council</strong>
            <span className="muted small">{t.tagline}</span>
          </div>
        </div>
        <button
          className="btn primary wide"
          onClick={() => {
            abortRef.current?.abort();
            setSession(null);
            setRunning(false);
          }}
        >
          <Icon name="plus" size={16} /> {t.newDecision}
        </button>
        <div className="history">
          <span className="eyebrow">{t.history}</span>
          {history.length === 0 && <p className="muted small">{t.historyEmpty}</p>}
          {history.map((item) => (
            <button key={item.id} className={`history-item ${session?.id === item.id ? "active" : ""}`} onClick={() => setSession(item)}>
              <span className="clamp">{item.question}</span>
              <span className="muted small">
                {new Date(item.createdAt).toLocaleDateString(lang === "ru" ? "ru-RU" : "en-GB")} · ${item.spentUsd.toFixed(2)}
              </span>
            </button>
          ))}
        </div>
        <div className="side-foot">
          <button className="btn ghost" onClick={() => setKeyOpen(!keyOpen)}>
            <Icon name="key" size={16} /> <span className={apiKey ? "ok-text" : "muted"}>{apiKey ? t.keyOk : t.keyMissing}</span>
          </button>
          {keyOpen && (
            <div className="key-box">
              <p className="muted small">{t.keyHint}</p>
              <input type="password" value={keyDraft} placeholder={t.keyPlaceholder} onChange={(e) => setKeyDraft(e.target.value)} aria-label={t.keyTitle} />
              <div className="row">
                <button
                  className="btn primary"
                  onClick={() => {
                    setApiKey(keyDraft.trim());
                    save(KEY_STORAGE, keyDraft.trim());
                    setKeyDraft("");
                    setKeyOpen(false);
                  }}
                >
                  {t.keySave}
                </button>
                {apiKey && (
                  <button
                    className="btn ghost"
                    onClick={() => {
                      setApiKey("");
                      save(KEY_STORAGE, "");
                    }}
                  >
                    {t.keyRemove}
                  </button>
                )}
              </div>
            </div>
          )}
          <div className="row toggles">
            <button className="btn ghost" onClick={() => setLang(lang === "ru" ? "en" : "ru")} aria-label="language">
              {lang === "ru" ? "EN" : "RU"}
            </button>
            <button className="btn ghost" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} aria-label={t.theme}>
              <Icon name={theme === "dark" ? "sun" : "moon"} size={16} />
            </button>
            <a className="btn ghost" href="https://github.com/Ignatmyai/ai-council" target="_blank" rel="noreferrer" aria-label="GitHub">
              <Icon name="github" size={16} />
            </a>
          </div>
        </div>
      </aside>

      <main className="main">
        {!session && (
          <section className="hero">
            <h1>{t.heroTitle}</h1>
            <p className="lead">{t.heroText}</p>
            <div className="ask">
              <label htmlFor="q">{t.questionLabel}</label>
              <textarea id="q" rows={3} value={question} placeholder={t.questionPlaceholder} onChange={(e) => setQuestion(e.target.value)} />
              <details>
                <summary>{t.contextLabel}</summary>
                <textarea rows={4} value={context} placeholder={t.contextPlaceholder} onChange={(e) => setContext(e.target.value)} />
              </details>
              <div className="modes" role="radiogroup" aria-label={t.mode}>
                {(["consultation", "consilium"] as Mode[]).map((m) => (
                  <button key={m} role="radio" aria-checked={mode === m} className={`mode ${mode === m ? "active" : ""}`} onClick={() => setMode(m)}>
                    <strong>{m === "consultation" ? t.consultation : t.consilium}</strong>
                    <span className="muted small">{m === "consultation" ? t.consultationHint : t.consiliumHint}</span>
                  </button>
                ))}
              </div>
              <div className="row between">
                <label className="budget">
                  <span className="small">{t.budget}</span>
                  <input type="number" min={0.05} step={0.05} value={budget} onChange={(e) => setBudget(Math.max(0.05, Number(e.target.value) || 0.5))} />
                  <span className="muted small">{t.budgetHint}</span>
                </label>
                <div className="row">
                  <button className="btn ghost" onClick={() => run(true)}>
                    {t.demo}
                  </button>
                  <button className="btn primary big" disabled={(!apiKey && !serverKey) || question.trim().length < 10} onClick={() => run(false)}>
                    {t.run}
                  </button>
                </div>
              </div>
              {!apiKey && !serverKey && <p className="muted small">{t.keyMissing}. {t.keyHint}</p>}
            </div>
          </section>
        )}

        {session && (
          <section className="session">
            {session.demo && <div className="banner">{t.demoBanner}</div>}
            <header className="session-head">
              <div>
                <span className="eyebrow">{session.mode === "consilium" ? t.consilium : t.consultation}</span>
                <h2>{session.question}</h2>
                <StageBar state={session} t={t} />
              </div>
              <CostMeter state={session} t={t} />
            </header>

            {session.quorum && session.quorum.quorum !== "full" && <div className={`banner ${session.quorum.quorum === "failed" ? "bad" : "warn"}`}>{t.quorum[session.quorum.quorum]}</div>}

            <div className="roles">
              {session.roles.map((role) => (
                <RoleCard key={role.id} role={role} lang={session.lang} t={t} />
              ))}
            </div>

            <AgreementMap state={session} lang={session.lang} t={t} />
            <DecisionView state={session} t={t} onCopy={copy} onDownload={download} copied={copied} />
            {session.error && <div className="banner bad">{errorText(session.error)}</div>}
            {running && !session.card && <p className="muted small center">{t.stages[session.stage === "idle" ? "round_one" : session.stage]}…</p>}
          </section>
        )}
        <footer className="foot muted small">{t.footer}</footer>
      </main>
    </div>
  );
}
