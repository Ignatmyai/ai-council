"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

import { useByok } from "@/components/byok/byok-client";

const navigation = [
  {
    href: "/",
    label: "Новое решение",
    icon: "＋",
  },
  {
    href: "/history",
    label: "История",
    icon: "◷",
  },
  { href: "/privacy", label: "Как это работает", icon: "ⓘ" }, // legal-min
];

type Props = {
  // Below 760 px: the menu is open over the page (from the "Меню" button in the topbar).
  open: boolean;
  onClose: () => void;
};

export default function Sidebar({ open, onClose }: Props) {
  const pathname = usePathname();
  const closeButton = useRef<HTMLButtonElement>(null);
  const router = useRouter();
  // byok: "Сменить ключ" erases the visitor's key from this browser and shows the key screen.
  const { mode, key, clearKey } = useByok();

  useEffect(() => {
    if (!open) return;
    closeButton.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.getElementById("app-menu-button")?.focus();
    };
  }, [open, onClose]);

  return (
    <>
    {open ? (
      <div
        className="fixed inset-0 z-40 bg-black/60 min-[760px]:hidden"
        aria-hidden="true"
        data-testid="menu-backdrop"
        onClick={onClose}
      />
    ) : null}
    <aside
      id="app-menu"
      className={`${open ? "fixed inset-y-0 left-0 z-50 flex" : "hidden"} h-screen w-64 shrink-0 flex-col border-r border-zinc-800 bg-zinc-950 p-5 min-[760px]:static min-[760px]:flex`}
    >
      <button
        ref={closeButton}
        type="button"
        aria-label="Закрыть меню"
        onClick={onClose}
        className="absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-lg text-xl text-zinc-400 hover:bg-zinc-900 hover:text-white min-[760px]:hidden"
      >
        ✕
      </button>
      <Link
        href="/"
        onClick={onClose}
        className="rounded-xl px-3 py-3"
        data-brand
      >
        <p className="text-xl font-semibold tracking-tight text-white">
          MY AI
        </p>

        <p className="mt-1 text-xs uppercase tracking-[0.2em] text-zinc-600">
          Council
        </p>
      </Link>

      <nav className="mt-8 space-y-1">
        {navigation.map((item) => {
          const active =
            item.href === "/"
              ? pathname === "/"
              : pathname.startsWith(
                  item.href,
                );

          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onClose}
              className={`flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-medium transition ${
                active
                  ? "bg-white text-black"
                  : "text-zinc-400 hover:bg-zinc-900 hover:text-white"
              }`}
            >
              <span className="w-5 text-center text-lg">
                {item.icon}
              </span>

              {item.label}
            </Link>
          );
        })}
      </nav>

      {mode === "byok" && key ? (
        <button
          type="button"
          onClick={() => {
            clearKey();
            onClose();
            router.push("/");
          }}
          className="mt-1 flex items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium text-zinc-400 transition hover:bg-zinc-900 hover:text-white"
        >
          <span className="w-5 text-center text-lg">⟲</span>
          Сменить ключ
        </button>
      ) : null}

      <div className="mt-auto rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
        <p className="text-xs font-medium text-zinc-300">
          Состав совета
        </p>

        <p className="mt-2 text-xs leading-5 text-zinc-600">
          5 ИИ-экспертов
          готовы к работе.
        </p>
      </div>
    </aside>
    </>
  );
}