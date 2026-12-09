// "Как это работает и конфиденциальность" (legal-min): one page, Russian first, English below.
// Only facts checked against the code.
// Numbers and names (lifetime of working data, spending caps, number of experts and model calls,
// model companies, current mode) come from lib/privacy/facts.ts, i.e. from the engine itself.
// Latin words inside the Russian part (OpenRouter, company names, localStorage...) and the whole
// English part carry lang="en": the Russian-text scanner (tests/e2e/ru-scanner.spec.ts) skips them.
// Styles: the existing classes of the history page and its cards, no new design.
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import type { ReactNode } from "react";

import { DEMO_MODE } from "@/lib/demo/mode";
import { privacyFacts } from "@/lib/privacy/facts";

export const metadata: Metadata = {
  title: "Как это работает и конфиденциальность — MY AI Council",
};

const OPENROUTER_PRIVACY = "https://openrouter.ai/privacy";
const OPENROUTER_TERMS = "https://openrouter.ai/terms";
const UPDATED = "08.12.2026";

const cardClass = "rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 sm:p-6";
const h2Class = "text-lg font-semibold text-white";
const listClass = "mt-3 list-disc space-y-2 pl-5 text-sm leading-6 text-zinc-300";
const textLinkClass =
  "inline-flex min-h-11 items-center font-medium text-white underline underline-offset-4 hover:text-zinc-300";

// A Latin word inside the Russian text.
function En({ children }: { children: ReactNode }) {
  return <span lang="en">{children}</span>;
}

function OutLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={textLinkClass}>
      {children}
    </a>
  );
}

// 1 час, 2 часа, 5 часов, 24 часа, 1.5 часа.
function hoursRu(value: number): string {
  if (!Number.isInteger(value)) return `${value} часа`;
  const mod10 = value % 10;
  const mod100 = value % 100;
  if (mod10 === 1 && mod100 !== 11) return `${value} час`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${value} часа`;
  return `${value} часов`;
}

function hoursEn(value: number): string {
  return `${value} ${value === 1 ? "hour" : "hours"}`;
}

function usd(value: number): string {
  return `$${Number.isInteger(value) ? value : value.toFixed(2)}`;
}

export default async function PrivacyPage() {
  // Facts are read at request time from the server environment (mode, lifetime, caps).
  // pages-demo: the static demo has no request time; its facts are read once at build time.
  if (!DEMO_MODE) await connection();
  const facts = privacyFacts();
  const companies = facts.companies.join(", ");

  return (
    <div className="mx-auto max-w-6xl space-y-8" data-testid="privacy-page" data-ttl-hours={facts.ttlHours}>
      <header className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.18em] text-zinc-500">О сервисе</p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
            Как это работает и конфиденциальность
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">
            Здесь описано, как устроен код этого сайта: куда уходят ваш ключ и вопросы и что где
            хранится. Обновлено {UPDATED}.
          </p>
        </div>
        <a href="#en" lang="en" className={textLinkClass + " text-sm"}>
          English version ↓
        </a>
      </header>

      <div className="space-y-4" data-testid="privacy-ru">
        <p className="rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-3 text-sm leading-6 text-zinc-300" data-testid="privacy-mode">
          {facts.mode === "byok"
            ? "Сейчас сайт работает в режиме «свой ключ»: каждый посетитель платит за модели своим ключом. Ниже описан этот режим."
            : "Сейчас сайт работает в закрытом режиме владельца. Ниже описан режим «свой ключ», в котором сайт открывается посетителям; отличия режима владельца — в конце."}
        </p>

        <section className={cardClass}>
          <h2 className={h2Class}>Как это работает</h2>
          <ul className={listClass}>
            <li>Вы описываете одно трудное решение.</li>
            <li>
              По вопросу готовится бриф — короткая постановка задачи. Если не хватает деталей,
              сайт попросит их уточнить.
            </li>
            <li>
              {facts.expertCount} ИИ-экспертов с постоянными ролями (архитектор, критик,
              исследователь, продукт и бизнес, безопасность и риски) отвечают независимо друг от
              друга.
            </li>
            <li>Отдельная модель сравнивает ответы: где эксперты согласны и где разошлись.</li>
            <li>Эксперты видят расхождения и пересматривают свои выводы.</li>
            <li>Председатель пишет итоговое решение с рисками и мнением меньшинства.</li>
            <li>
              На одно решение уходит около {facts.modelCalls} запросов к моделям; больше — при
              повторах после ошибок и переходе на запасную модель.
            </li>
            <li>
              Платит владелец ключа <En>OpenRouter</En> — со своего счёта на <En>openrouter.ai</En>.
              Перед запуском показывается примерная цена. Предел трат на одно решение —{" "}
              {usd(facts.councilBudgetUsd)}, на бриф — {usd(facts.briefBudgetUsd)} (настройки сервера). Свой
              лимит можно задать и самому ключу на <En>openrouter.ai</En>.
            </li>
          </ul>
        </section>

        <section className={cardClass} id="key">
          <h2 className={h2Class}>Ваш ключ <En>OpenRouter</En></h2>
          <ul className={listClass}>
            <li>
              Хранится только в вашем браузере: по умолчанию в хранилище вкладки (
              <En>sessionStorage</En>) — забывается, когда вы закрываете вкладку; с галочкой
              «Запомнить на этом устройстве» — в <En>localStorage</En>, до нажатия «Сменить ключ» или
              очистки данных сайта.
            </li>
            <li>
              Передаётся на наш сервер в заголовке каждого запроса сайта и используется только для
              запросов к <En>OpenRouter</En> от вашего имени.
            </li>
            <li>
              Сервер не записывает ключ ни в файлы, ни в журнал — так устроен код, и это проверяет
              автоматический тест. Временная папка на сервере названа по хешу ключа с секретной
              солью сервера, а не по самому ключу.
            </li>
            <li>
              Проверка ключа при входе — один бесплатный запрос к <En>OpenRouter</En>: принят ли
              ключ и есть ли на нём деньги.
            </li>
            <li>Ключ владельца сайта в этом режиме не используется ни в одном запросе.</li>
            <li>
              Удалить ключ из браузера — пункт меню «Сменить ключ». Отключить сам ключ можно на{" "}
              <En>openrouter.ai</En> в разделе ключей.
            </li>
          </ul>
        </section>

        <section className={cardClass}>
          <h2 className={h2Class}>Куда уходят ваши вопросы</h2>
          <ul className={listClass}>
            <li>
              Текст вопроса, ответы на уточнения и промежуточные результаты приходят на наш сервер —
              без этого совет не работает.
            </li>
            <li>
              Сервер отправляет их в <En>OpenRouter</En>, а <En>OpenRouter</En> — компаниям, чьи
              модели работают в совете. Сейчас это <En>{companies}</En>.
            </li>
            <li>
              В каждом запросе сайт просит <En>OpenRouter</En> не отправлять его провайдерам, которые
              собирают данные, а для части моделей — только провайдерам без хранения данных. Как это
              выполняется, решают <En>OpenRouter</En> и провайдеры моделей: мы не можем проверить и
              обещать, что они делают с данными. Их правила — у них.
            </li>
            <li>
              Правила <En>OpenRouter</En>:{" "}
              <OutLink href={OPENROUTER_PRIVACY}>политика конфиденциальности ↗</OutLink>,{" "}
              <OutLink href={OPENROUTER_TERMS}>условия использования ↗</OutLink>.
            </li>
            <li>Не пишите в вопросе то, чем не готовы поделиться с этими компаниями.</li>
            <li>На страницах сайта нет сторонних счётчиков и аналитики.</li>
          </ul>
        </section>

        <section className={cardClass}>
          <h2 className={h2Class}>Что хранится в вашем браузере</h2>
          <ul className={listClass}>
            <li>Ключ, если вы его ввели (см. выше).</li>
            <li>
              История решений — в <En>localStorage</En> этого браузера: текст вопроса, бриф и ответы на
              уточнения, итоговое решение, стоимость и время. Сохраняются завершённые решения.
            </li>
            <li>
              На странице <Link href="/history" className={textLinkClass}>«История»</Link>: «Скачать
              мои решения» — один файл со всей историей (ключа в нём нет); «Очистить» — удаляет
              историю из этого браузера. «Сменить ключ» историю не стирает. Очистка данных сайта в
              настройках браузера удаляет и ключ, и историю.
            </li>
          </ul>
        </section>

        <section className={cardClass}>
          <h2 className={h2Class}>Что хранится на сервере</h2>
          <ul className={listClass}>
            <li>
              Временные рабочие данные разбора — вопрос, бриф, ответы экспертов, сравнение, итоговое
              решение, учёт расходов — в отдельной папке для каждого ключа. Другие посетители их не
              видят и не получают из общего кеша.
            </li>
            <li data-testid="privacy-ttl-ru">
              Папка удаляется, когда по ключу не было запросов {hoursRu(facts.ttlHours)}. Удаление
              запускается запросами к сайту не чаще раза в 10 минут, поэтому файлы могут пролежать
              немного дольше срока.
            </li>
            <li>Общей истории решений на сервере в этом режиме нет.</li>
            <li>
              В журнал сервера приложение пишет технические сообщения об ошибках, в том числе текст
              ошибки от <En>OpenRouter</En>. Ключ и тексты вопросов и ответов приложение туда не
              пишет.
            </li>
            <li>
              Журналы веб-сервера перед приложением и резервные копии настраивает владелец сайта —
              эта страница описывает только код приложения.
            </li>
          </ul>
        </section>

        <section className={cardClass}>
          <h2 className={h2Class}>Защита от злоупотреблений</h2>
          <ul className={listClass}>
            <li>
              Сайт ограничивает частоту запросов и число одновременных разборов с одного адреса.
              Счётчики живут в памяти сервера и не записываются на диск; тексты запросов и ключи
              защита не сохраняет.
            </li>
          </ul>
        </section>

        <section className={cardClass}>
          <h2 className={h2Class}>Режим владельца</h2>
          <p className="mt-3 text-sm leading-6 text-zinc-400">
            В закрытом режиме владельца запросы к моделям оплачиваются ключом владельца на сервере, а
            история решений хранится на сервере в общей папке, без автоудаления.
          </p>
        </section>

        <p className="text-sm leading-6 text-zinc-400">Вопросы по данным — владельцу сайта.</p>
      </div>

      <div lang="en" id="en" className="space-y-4 border-t border-zinc-800 pt-8" data-testid="privacy-en">
        <h2 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">How it works and privacy</h2>
        <p className="max-w-2xl text-sm leading-6 text-zinc-400">
          This describes how this site&apos;s code works: where your key and questions go and what is
          stored where. Updated {UPDATED}.{" "}
          {facts.mode === "byok"
            ? "The site currently runs in “your own key” mode: every visitor pays for the models with their own key."
            : "The site currently runs in the closed owner mode. Below is the “your own key” mode the site is opened to visitors in; the owner mode is described at the end."}
        </p>

        <section className={cardClass}>
          <h3 className={h2Class}>How it works</h3>
          <ul className={listClass}>
            <li>You describe one hard decision.</li>
            <li>A brief (a short statement of the task) is prepared; if details are missing, the site asks for them.</li>
            <li>
              {facts.expertCount} AI experts with fixed roles (architect, critic, researcher, product
              and business, security and risk) answer independently.
            </li>
            <li>A separate model compares the answers: where the experts agree and where they differ.</li>
            <li>The experts see the disagreements and revise their conclusions.</li>
            <li>A chair writes the final decision with the risks and the minority view.</li>
            <li>
              One decision takes about {facts.modelCalls} model requests; more with retries after errors
              and fallback models.
            </li>
            <li>
              The key owner pays, from their own OpenRouter balance. An estimated price is shown before
              the start. Spending cap per decision: {usd(facts.councilBudgetUsd)}, per brief:{" "}
              {usd(facts.briefBudgetUsd)} (server settings). You can also set a limit on the key itself
              at openrouter.ai.
            </li>
          </ul>
        </section>

        <section className={cardClass}>
          <h3 className={h2Class}>Your OpenRouter key</h3>
          <ul className={listClass}>
            <li>
              Stored only in your browser: in sessionStorage by default (forgotten when you close the
              tab); with “Запомнить на этом устройстве” (remember on this device) in localStorage, until
              you press “Сменить ключ” (change key) or clear the site data.
            </li>
            <li>
              Sent to our server in a header of every request of the site and used only for requests to
              OpenRouter on your behalf.
            </li>
            <li>
              The server writes the key neither to files nor to the log — that is how the code works, and
              an automated test checks it. The temporary folder on the server is named by a salted hash
              of the key, not by the key.
            </li>
            <li>Checking the key on entry is one free request to OpenRouter: is the key accepted and does it have money.</li>
            <li>The site owner&apos;s key is not used for any request in this mode.</li>
            <li>
              To remove the key from the browser use “Сменить ключ” in the menu. The key itself can be
              disabled at openrouter.ai in the keys section.
            </li>
          </ul>
        </section>

        <section className={cardClass}>
          <h3 className={h2Class}>Where your questions go</h3>
          <ul className={listClass}>
            <li>
              Your question, answers to clarifying questions and intermediate results come to our server —
              the council cannot work without them.
            </li>
            <li>
              The server sends them to OpenRouter, and OpenRouter to the companies whose models work in the
              council. Currently: {companies}.
            </li>
            <li>
              Every request asks OpenRouter not to route it to providers that collect data, and for some
              models only to providers without data retention. How this is honoured is up to OpenRouter and
              the model providers: we cannot verify or promise what they do with the data. Their rules
              apply.
            </li>
            <li>
              OpenRouter rules: <OutLink href={OPENROUTER_PRIVACY}>privacy policy ↗</OutLink>,{" "}
              <OutLink href={OPENROUTER_TERMS}>terms of service ↗</OutLink>.
            </li>
            <li>Do not put into a question anything you are not ready to share with these companies.</li>
            <li>There are no third-party trackers or analytics on the site&apos;s pages.</li>
          </ul>
        </section>

        <section className={cardClass}>
          <h3 className={h2Class}>What is stored in your browser</h3>
          <ul className={listClass}>
            <li>Your key, if you entered it (see above).</li>
            <li>
              Decision history, in this browser&apos;s localStorage: the question, the brief and your
              answers to clarifying questions, the final decision, cost and time. Completed decisions are
              saved.
            </li>
            <li>
              On the history page: “Скачать мои решения” (download my decisions) — one file with the whole
              history (without the key); “Очистить” (clear) — removes the history from this browser.
              “Сменить ключ” does not erase the history. Clearing site data in the browser settings
              removes both the key and the history.
            </li>
          </ul>
        </section>

        <section className={cardClass}>
          <h3 className={h2Class}>What is stored on the server</h3>
          <ul className={listClass}>
            <li>
              Temporary working data of a run — question, brief, expert answers, comparison, final
              decision, spending records — in a separate folder per key. Other visitors cannot see it or
              get it from a shared cache.
            </li>
            <li data-testid="privacy-ttl-en">
              The folder is deleted when the key has made no requests for {hoursEn(facts.ttlHours)}.
              Deletion is triggered by requests to the site at most every 10 minutes, so files may stay a
              little longer.
            </li>
            <li>There is no shared decision history on the server in this mode.</li>
            <li>
              The application writes technical error messages to the server log, including error text
              from OpenRouter. The application does not write the key or the texts of questions and
              answers there.
            </li>
            <li>
              Logs of the web server in front of the application and server backups are set up by the
              site owner — this page describes only the application code.
            </li>
          </ul>
        </section>

        <section className={cardClass}>
          <h3 className={h2Class}>Abuse protection</h3>
          <ul className={listClass}>
            <li>
              The site limits the request rate and the number of simultaneous runs per address. The
              counters live in the server&apos;s memory and are not written to disk; the protection does
              not store request texts or keys.
            </li>
          </ul>
        </section>

        <section className={cardClass}>
          <h3 className={h2Class}>Owner mode</h3>
          <p className="mt-3 text-sm leading-6 text-zinc-400">
            In the closed owner mode, model requests are paid with the owner&apos;s key on the server, and
            the decision history is stored on the server in a shared folder, without automatic deletion.
          </p>
        </section>

        <p className="text-sm leading-6 text-zinc-400">Questions about data: contact the site owner.</p>
      </div>
    </div>
  );
}
