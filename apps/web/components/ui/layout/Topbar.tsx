"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { useByok } from "@/components/byok/byok-client";
import { DEMO_MODE } from "@/lib/demo/mode";

type BalanceResponse = {
  usageUsd: number | null;
  limitUsd: number | null;
  remainingUsd: number | null;
  error?: string;
};

function formatUsd(value: number | null): string {
  if (value === null || !Number.isFinite(value)) {
    return "—";
  }
  return "$" + value.toFixed(2);
}

type Props = {
  // Below 760 px: the "Меню" button opens the sidebar over the page.
  menuOpen: boolean;
  onMenuClick: () => void;
};

export default function Topbar({ menuOpen, onMenuClick }: Props) {
  const [balance, setBalance] = useState<BalanceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  // byok: the balance is asked only after the server said its mode. byok: only with the
  // visitor's key, and it is the remaining limit of THAT key (the owner's balance is never shown).
  const { mode, key } = useByok();
  // pages-demo: the demo has no key and no balance.
  const showBalance = !DEMO_MODE && (mode === "owner" || (mode === "byok" && Boolean(key)));

  useEffect(() => {
    if (!showBalance) return;
    let cancelled = false;

    async function loadBalance() {
      try {
        const res = await fetch("/api/billing/balance", {
          cache: "no-store",
        });
        const data = (await res.json()) as BalanceResponse;
        if (!cancelled) {
          setBalance(data);
        }
      } catch {
        if (!cancelled) {
          setBalance({ usageUsd: null, limitUsd: null, remainingUsd: null, error: "network" });
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadBalance();

    return () => {
      cancelled = true;
    };
  }, [showBalance, key]);

  const displayValue = loading
    ? "..."
    : balance?.remainingUsd !== null && balance?.remainingUsd !== undefined
      ? formatUsd(balance.remainingUsd)
      : balance?.usageUsd !== null && balance?.usageUsd !== undefined
        ? formatUsd(balance.usageUsd)
        : "нет данных";

  const label =
    balance?.remainingUsd !== null && balance?.remainingUsd !== undefined
      ? mode === "byok" ? "Остаток ключа" : "Баланс"
      : balance?.usageUsd !== null && balance?.usageUsd !== undefined
        ? "Израсходовано"
        : "Баланс";

  return (
    <header className="h-16 border-b border-zinc-800 bg-zinc-950 flex items-center justify-between gap-3 px-4 min-[760px]:gap-0 min-[760px]:px-8">
      <div className="flex min-w-0 items-center gap-2">
      <button
        id="app-menu-button"
        type="button"
        aria-label="Меню"
        aria-controls="app-menu"
        aria-expanded={menuOpen}
        onClick={onMenuClick}
        className="-ml-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-2xl text-zinc-300 hover:bg-zinc-900 hover:text-white min-[760px]:hidden"
      >
        ☰
      </button>
      <div className="min-w-0">
        <h2 className="text-xl font-semibold text-white">
          Совет экспертов
        </h2>
        <p className="text-sm text-zinc-500 max-[759px]:truncate">
          С возвращением.
        </p>
      </div>
      </div>
      <div className="flex min-w-0 items-center gap-4">
        {!DEMO_MODE && (mode !== "byok" || key) ? (
        <div
          className="rounded-lg bg-zinc-900 px-3 py-2 text-sm text-zinc-400 max-[759px]:truncate min-[760px]:px-4"
          title={label}
        >
          {label}: {displayValue}
        </div>
        ) : null}
        {/* Same target as the menu item "Новое решение" (ru-texts; was "New Council" without a handler). */}
        <Link
          href="/"
          className="hidden rounded-lg bg-white text-black px-4 py-2 font-medium hover:bg-zinc-200 transition min-[760px]:block"
        >
          Новое решение
        </Link>
      </div>
    </header>
  );
}
