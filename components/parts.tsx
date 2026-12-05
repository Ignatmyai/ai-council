"use client";

import { useState } from "react";
import type { Dict } from "@/lib/i18n";
import { ROLE_META } from "@/lib/roles";
import type { RoleState, SessionState } from "@/lib/session";
import type { Lang, RoleId, Severity, Stage } from "@/lib/types";

// ---------- icons (inline, no dependency) ----------
const paths: Record<string, string> = {
  architect: "M3 21h18M5 21V9l7-5 7 5v12M9 21v-6h6v6",
  critic: "M12 3l9 16H3L12 3zm0 6v4m0 3v.5",
  researcher: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zm9 16l-4-4",
  product: "M4 19h16M7 16V9m5 7V5m5 11v-4",
  security: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z",
  check: "M5 12l5 5 9-10",
  x: "M6 6l12 12M18 6L6 18",
  spark: "M12 3v4m0 10v4M3 12h4m10 0h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6",
  plus: "M12 5v14M5 12h14",
  key: "M15 7a4 4 0 1 1-3.9 5H3v3h3v3h3v-3h2.1A4 4 0 0 1 15 7z",
  sun: "M12 4V2m0 20v-2m8-8h2M2 12h2m13.7-5.7l1.4-1.4M4.9 19.1l1.4-1.4m0-11.4L4.9 4.9m14.2 14.2l-1.4-1.4M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z",
  moon: "M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z",
  copy: "M8 8h11v11H8zM5 16V5h11",
  download: "M12 4v11m-5-5l5 5 5-5M5 20h14",
  github: "M9 19c-4 1.5-4-2-6-2.5m12 4.5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1-.3-3.4 1.3a11.6 11.6 0 0 0-6 0C6.8 2.8 5.8 3.1 5.8 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4.4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21",
};

export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name] ?? paths.spark} />
    </svg>
  );
}

export const roleName = (id: RoleId, lang: Lang) => ROLE_META[id].name[lang];
export const roleShort = (id: RoleId, lang: Lang) => ROLE_META[id].short[lang];
const pct = (v: number) => `${Math.round(v * 100)}%`;
const shortModel = (model: string) => model.split("/").pop() ?? model;

function List({ items }: { items: readonly string[] }) {
  if (!items.length) return null;
  return (
    <ul className="list">
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  );
}

function SeverityTag({ level }: { level: Severity }) {
  return <span className={`sev sev-${level}`}>{level}</span>;
}

// ---------- stage progress 1-2-3-4 ----------
export function StageBar({ state, t }: { state: SessionState; t: Dict }) {
  const steps: Stage[] = state.mode === "consilium" ? ["round_one", "comparison", "round_two", "synthesis"] : ["round_one", "comparison", "synthesis"];
  const order: Array<Stage | "idle"> = ["idle", "round_one", "comparison", "round_two", "synthesis", "done"];
  const current = order.indexOf(state.stage);
  return (
    <ol className="stages">
      {steps.map((step, i) => {
        const index = order.indexOf(step);
        const skipped = step === "round_two" && state.roundTwoSkipped && current > index;
        const status = state.stage === "done" || current > index ? "done" : current === index ? "active" : "todo";
        return (
          <li key={step} className={`stage stage-${skipped ? "skipped" : status}`}>
            <span className="stage-num">{status === "done" && !skipped ? <Icon name="check" size={14} /> : i + 1}</span>
            <span>{t.stages[step]}</span>
          </li>
        );
      })}
    </ol>
  );
}

// ---------- cost meter ----------
export function CostMeter({ state, t }: { state: SessionState; t: Dict }) {
  const ratio = state.limitUsd > 0 ? Math.min(1, state.spentUsd / state.limitUsd) : 0;
  return (
    <div className="meter" title={t.budgetHint}>
      <div className="meter-row">
        <span className="meter-value">${state.spentUsd.toFixed(3)}</span>
        <span className="muted">
          {t.of} ${state.limitUsd.toFixed(2)}
        </span>
      </div>
      <div className="meter-track">
        <div className="meter-fill" style={{ width: `${ratio * 100}%` }} />
      </div>
      {state.totals && (
        <div className="meter-row muted small">
          <span>
            {t.time} {Math.round(state.totals.durationMs / 1000)} s
          </span>
          <span>
            {state.totals.calls} {t.calls}
          </span>
        </div>
      )}
    </div>
  );
}

// ---------- expert card ----------
export function RoleCard({ role, lang, t }: { role: RoleState; lang: Lang; t: Dict }) {
  const [open, setOpen] = useState(false);
  const a = role.answer;
  return (
    <article className={`role role-${role.status}`}>
      <header className="role-head">
        <span className={`role-icon icon-${role.id}`}>
          <Icon name={role.id} />
        </span>
        <div className="role-title">
          <strong>{roleName(role.id, lang)}</strong>
          <span className="muted small mono">
            {shortModel(role.model)}
            {role.usage?.usedFallback ? ` · ${t.fallback}` : ""}
          </span>
        </div>
        <span className={`chip chip-${role.status}`}>
          {role.status === "thinking" ? <span className="dots">{t.thinking}</span> : role.status === "done" ? pct(a?.confidence ?? 0) : role.status === "failed" ? t.failed : t.waiting}
        </span>
      </header>
      {role.status === "thinking" && <div className="skeleton" />}
      {role.status === "failed" && <p className="muted small">{role.failure === "budget" ? t.budgetSkip : role.failure}</p>}
      {a && (
        <>
          <p className="role-summary">{a.summary || a.recommendation}</p>
          <div className="conf">
            <div className="conf-fill" style={{ width: pct(a.confidence) }} />
          </div>
          {role.revision && (
            <p className={`revision rev-${role.revision.position}`}>
              <strong>{t.revised[role.revision.position]}:</strong> {role.revision.whatChanged || role.revision.revisedRecommendation}
            </p>
          )}
          {open && (
            <div className="role-more">
              <h4>{t.recommendation}</h4>
              <p>{a.recommendation}</p>
              {a.reasoning.length > 0 && <h4>{t.reasoning}</h4>}
              <List items={a.reasoning} />
              {a.risks.length > 0 && <h4>{t.risks}</h4>}
              <ul className="list">
                {a.risks.map((r, i) => (
                  <li key={i}>
                    <SeverityTag level={r.severity} /> {r.risk}
                    {r.mitigation ? <span className="muted"> → {r.mitigation}</span> : null}
                  </li>
                ))}
              </ul>
              {a.missingInfo.length > 0 && <h4>{t.missing}</h4>}
              <List items={a.missingInfo} />
            </div>
          )}
          <button className="link" onClick={() => setOpen(!open)}>
            {open ? t.showLess : t.showMore}
          </button>
        </>
      )}
    </article>
  );
}

// ---------- agreement map ----------
function Ring({ value }: { value: number }) {
  const r = 26;
  const c = 2 * Math.PI * r;
  return (
    <svg width="70" height="70" viewBox="0 0 70 70" className="ring" aria-hidden="true">
      <circle cx="35" cy="35" r={r} className="ring-bg" />
      <circle cx="35" cy="35" r={r} className="ring-fg" strokeDasharray={`${c * value} ${c}`} transform="rotate(-90 35 35)" />
      <text x="35" y="40" textAnchor="middle" className="ring-text">
        {pct(value)}
      </text>
    </svg>
  );
}

export function AgreementMap({ state, lang, t }: { state: SessionState; lang: Lang; t: Dict }) {
  const c = state.comparison;
  if (!c) return null;
  const who = (label: string) => {
    const id = state.labels?.[label];
    return id ? roleShort(id, lang) : label;
  };
  return (
    <section className="panel">
      <div className="panel-head">
        <Ring value={c.agreementScore} />
        <div>
          <h3>{t.agreement}</h3>
          {state.roundTwoSkipped && <p className="muted small">{t.roundTwoSkipped[state.roundTwoSkipped]}</p>}
        </div>
      </div>
      <div className="map">
        <div className="map-col ok">
          <h4>
            <Icon name="check" size={15} /> {t.consensus}
          </h4>
          <List items={c.consensus} />
        </div>
        <div className="map-col warn">
          <h4>
            <Icon name="critic" size={15} /> {t.disagreements}
          </h4>
          {c.disagreements.length === 0 && <p className="muted small">{t.noDisagreements}</p>}
          {c.disagreements.map((d, i) => (
            <div key={i} className="dispute">
              <strong>{d.topic}</strong>
              <ul className="list">
                {d.positions.map((p, j) => (
                  <li key={j}>
                    <span className="who">{who(p.expert)}</span> {p.stance}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
      {c.uniqueInsights.length > 0 && (
        <div className="insights">
          {c.uniqueInsights.map((u, i) => (
            <p key={i}>
              <Icon name="spark" size={15} /> <span className="who">{who(u.expert)}</span> {u.insight}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}

// ---------- decision card ----------
export function DecisionView({ state, t, onCopy, onDownload, copied }: { state: SessionState; t: Dict; onCopy: () => void; onDownload: () => void; copied: boolean }) {
  const card = state.card;
  if (!card) return null;
  return (
    <section className="panel decision">
      <div className="decision-top">
        <span className="eyebrow">{t.decision}</span>
        <div className="actions">
          <button className="btn ghost" onClick={onCopy}>
            <Icon name="copy" size={16} /> {copied ? t.copied : t.copyMd}
          </button>
          <button className="btn ghost" onClick={onDownload}>
            <Icon name="download" size={16} /> {t.downloadMd}
          </button>
        </div>
      </div>
      <p className="decision-text">{card.decision}</p>
      <div className="conf-line">
        <span className="muted small">
          {t.confidence} {pct(card.confidence)}
        </span>
        <div className="conf big">
          <div className="conf-fill" style={{ width: pct(card.confidence) }} />
        </div>
        {card.confidenceNote && <span className="muted small">{card.confidenceNote}</span>}
      </div>
      <div className="grid2">
        <div>
          <h4>{t.rationale}</h4>
          <List items={card.rationale} />
        </div>
        <div>
          <h4>{t.nextSteps}</h4>
          <ol className="list steps">
            {card.nextSteps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
        </div>
        <div>
          <h4>{t.risks}</h4>
          <ul className="list">
            {card.risks.map((r, i) => (
              <li key={i}>
                <SeverityTag level={r.severity} /> {r.risk}
                {r.mitigation ? <span className="muted"> → {r.mitigation}</span> : null}
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h4>{t.stopConditions}</h4>
          <List items={card.stopConditions} />
        </div>
        {card.openQuestions.length > 0 && (
          <div>
            <h4>{t.openQuestions}</h4>
            <List items={card.openQuestions} />
          </div>
        )}
        {card.alternatives.length > 0 && (
          <div>
            <h4>{t.alternatives}</h4>
            <ul className="list">
              {card.alternatives.map((a, i) => (
                <li key={i}>
                  <strong>{a.option}</strong> <span className="muted">— {a.whyNot}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {card.dissentKept.length > 0 && (
        <div className="dissent">
          <h4>{t.dissentKept}</h4>
          <List items={card.dissentKept} />
        </div>
      )}
    </section>
  );
}
