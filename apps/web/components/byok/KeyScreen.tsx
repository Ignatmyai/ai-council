"use client";

// "Вставьте свой ключ OpenRouter" (byok): first screen in byok mode while the browser has no key.
// The key is checked with one free request (POST /api/key/check -> GET /key at OpenRouter) and only
// then saved in this browser. Styles are the existing ones of the main screen (TaskStep).
import Link from "next/link";
import { useState, type FormEvent } from "react";

import { useByok, VISITOR_KEY_HEADER } from "@/components/byok/byok-client";

export const KEY_ERROR_TEXTS = {
  empty: "Вставьте ключ — он начинается с «sk-or-».",
  invalid_key:
    "Ключ не подошёл: OpenRouter его не принял. Проверьте, что ключ скопирован целиком, или создайте новый.",
  no_credits:
    "На ключе нет денег или исчерпан его лимит. Пополните баланс на openrouter.ai или увеличьте лимит ключа.",
  service_unavailable:
    "Не удалось проверить ключ: OpenRouter сейчас недоступен. Попробуйте ещё раз через минуту.",
} as const;

type KeyError = keyof typeof KEY_ERROR_TEXTS;

export function KeyScreen() {
  const { saveKey } = useByok();
  const [value, setValue] = useState("");
  const [visible, setVisible] = useState(false);
  const [remember, setRemember] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<KeyError | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const key = value.trim();

    if (key.length < 8) {
      setError("empty");
      return;
    }

    setChecking(true);
    setError(null);

    try {
      const response = await fetch("/api/key/check", {
        method: "POST",
        headers: { [VISITOR_KEY_HEADER]: key },
        cache: "no-store",
      });
      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        errorCode?: string;
      };

      if (response.ok && payload.ok) {
        saveKey(key, remember);
        return;
      }

      setError(
        payload.errorCode === "invalid_key" || payload.errorCode === "key_required"
          ? "invalid_key"
          : payload.errorCode === "no_credits"
            ? "no_credits"
            : "service_unavailable",
      );
    } catch {
      setError("service_unavailable");
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight text-white sm:text-4xl">
          Вставьте свой ключ OpenRouter
        </h1>
      </header>

      <form
        onSubmit={handleSubmit}
        data-testid="byok-key-screen"
        className="overflow-hidden rounded-3xl border border-zinc-800 bg-zinc-900 shadow-2xl shadow-black/20"
      >
        <section className="p-6 sm:p-8 lg:p-10">
          <div className="max-w-3xl">
            <p className="text-sm leading-6 text-zinc-400 sm:text-base">
              Совет работает на вашем ключе OpenRouter: запросы к моделям оплачиваются с вашего
              счёта на openrouter.ai. Ключ хранится только в этом браузере и передаётся на наш
              сервер с каждым запросом лишь для обращения к OpenRouter — сервер его не сохраняет.
            </p>
            <Link
              href="/privacy#key"
              className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-white underline underline-offset-4 hover:text-zinc-300"
            >
              Как мы обращаемся с ключом →
            </Link>

            <h2 className="mt-7 text-lg font-semibold text-white">Где взять ключ</h2>
            <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-6 text-zinc-300">
              <li>Откройте openrouter.ai, войдите или зарегистрируйтесь и пополните баланс.</li>
              <li>Откройте раздел ключей: меню профиля → Keys.</li>
              <li>
                Нажмите Create key, при желании задайте лимит в долларах, скопируйте ключ
                (начинается с «sk-or-») и вставьте ниже.
              </li>
            </ol>
            <a
              href="https://openrouter.ai/keys"
              target="_blank"
              rel="noreferrer"
              className="mt-4 inline-flex min-h-11 items-center text-sm font-medium text-white underline underline-offset-4 hover:text-zinc-300"
            >
              Открыть страницу ключей OpenRouter ↗
            </a>
          </div>

          <div className="mt-7 max-w-3xl">
            <label htmlFor="byok-key" className="block text-sm font-medium text-zinc-300">
              Ключ OpenRouter
            </label>
            <div className="mt-2 flex gap-2">
              <input
                id="byok-key"
                type={visible ? "text" : "password"}
                value={value}
                autoComplete="off"
                spellCheck={false}
                disabled={checking}
                onChange={(event) => {
                  setValue(event.target.value);
                  setError(null);
                }}
                placeholder="sk-or-v1-…"
                className="min-h-12 min-w-0 flex-1 rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-base text-white outline-none transition placeholder:text-zinc-600 focus:border-white focus:ring-4 focus:ring-white/5 disabled:opacity-60"
              />
              <button
                type="button"
                onClick={() => setVisible((current) => !current)}
                aria-pressed={visible}
                className="inline-flex min-h-12 shrink-0 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-950 px-4 text-sm font-medium text-white transition hover:border-zinc-500"
              >
                {visible ? "Скрыть" : "Показать"}
              </button>
            </div>

            <label className="mt-4 flex min-h-11 items-center gap-3 text-sm text-zinc-300">
              <input
                type="checkbox"
                checked={remember}
                onChange={(event) => setRemember(event.target.checked)}
                className="h-5 w-5 accent-white"
              />
              Запомнить на этом устройстве
            </label>
            <p className="text-xs leading-5 text-zinc-600">
              Без галочки ключ забудется, когда вы закроете вкладку. С галочкой он останется в этом
              браузере, пока вы не нажмёте «Сменить ключ».
            </p>
          </div>

          {error && (
            <div
              role="alert"
              data-testid="byok-key-error"
              className="mt-4 max-w-3xl rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm leading-6 text-red-200"
            >
              {KEY_ERROR_TEXTS[error]}
            </div>
          )}

          <div className="mt-6 flex flex-col gap-4 border-t border-zinc-800 pt-6 sm:flex-row sm:items-center sm:justify-between">
            <button
              type="submit"
              disabled={checking}
              className="inline-flex min-h-12 items-center justify-center rounded-xl bg-white px-6 py-3 text-sm font-semibold text-black transition hover:bg-zinc-200 disabled:cursor-wait disabled:opacity-60"
            >
              {checking ? "Проверяем ключ…" : "Проверить ключ и продолжить →"}
            </button>
            <p className="max-w-sm text-xs leading-5 text-zinc-600">
              Проверка — один бесплатный запрос к OpenRouter: узнаём, принят ли ключ и есть ли на
              нём деньги.
            </p>
          </div>
        </section>
      </form>
    </div>
  );
}
