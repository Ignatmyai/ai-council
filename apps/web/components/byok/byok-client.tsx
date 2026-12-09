"use client";

// Browser side of byok mode (byok).
// - The mode comes from the server (GET /api/config), not from a build-time variable.
// - The visitor's OpenRouter key lives ONLY in this browser: sessionStorage by default,
//   localStorage when "Запомнить на этом устройстве" is ticked.
// - Every same-origin request to /api/... gets the key in the x-openrouter-key header. Done with
//   one fetch wrapper instead of editing every fetch() call in the workflow, so no call can be
//   forgotten. In owner mode the wrapper is never installed.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

export type CouncilMode = "owner" | "byok";

export const VISITOR_KEY_HEADER = "x-openrouter-key";
const KEY_STORAGE = "my-ai-council.openrouter-key";

// Module state read by the fetch wrapper and by non-React helpers (council-api.ts).
let activeMode: CouncilMode | null = null;
let activeKey: string | null = null;

export function isByokActive(): boolean {
  return activeMode === "byok";
}

function readStoredKey(): { key: string | null; remembered: boolean } {
  try {
    const remembered = window.localStorage.getItem(KEY_STORAGE);
    if (remembered) return { key: remembered, remembered: true };
    return { key: window.sessionStorage.getItem(KEY_STORAGE), remembered: false };
  } catch {
    return { key: null, remembered: false };
  }
}

function forgetStoredKey() {
  try {
    window.localStorage.removeItem(KEY_STORAGE);
  } catch {}
  try {
    window.sessionStorage.removeItem(KEY_STORAGE);
  } catch {}
}

function isApiRequest(input: RequestInfo | URL): boolean {
  const raw =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  try {
    const url = new URL(raw, window.location.href);
    return url.origin === window.location.origin && url.pathname.startsWith("/api/");
  } catch {
    return false;
  }
}

let fetchWrapped = false;

function installKeyHeader() {
  if (fetchWrapped) return;
  fetchWrapped = true;
  const original = window.fetch.bind(window);

  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    if (activeMode !== "byok" || !activeKey || !isApiRequest(input)) {
      return original(input, init);
    }
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    if (!headers.has(VISITOR_KEY_HEADER)) headers.set(VISITOR_KEY_HEADER, activeKey);
    return original(input, { ...init, headers });
  };
}

type ByokState = {
  // null while /api/config has not answered yet.
  mode: CouncilMode | null;
  key: string | null;
  remembered: boolean;
  saveKey: (key: string, remember: boolean) => void;
  clearKey: () => void;
};

const ByokContext = createContext<ByokState>({
  mode: null,
  key: null,
  remembered: false,
  saveKey: () => {},
  clearKey: () => {},
});

export function useByok(): ByokState {
  return useContext(ByokContext);
}

export function ByokProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<CouncilMode | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [remembered, setRemembered] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function loadMode() {
      let next: CouncilMode = "owner";
      try {
        const response = await fetch("/api/config", { cache: "no-store" });
        const payload = (await response.json()) as { mode?: string };
        if (payload.mode === "byok") next = "byok";
      } catch {
        next = "owner";
      }
      if (cancelled) return;

      if (next === "byok") {
        const stored = readStoredKey();
        activeKey = stored.key;
        installKeyHeader();
        setKey(stored.key);
        setRemembered(stored.remembered);
      }
      activeMode = next;
      setMode(next);
    }

    void loadMode();
    return () => {
      cancelled = true;
    };
  }, []);

  const saveKey = useCallback((value: string, remember: boolean) => {
    forgetStoredKey();
    try {
      (remember ? window.localStorage : window.sessionStorage).setItem(KEY_STORAGE, value);
    } catch {
      // Storage blocked: the key still works until the tab is closed.
    }
    activeKey = value;
    setKey(value);
    setRemembered(remember);
  }, []);

  const clearKey = useCallback(() => {
    forgetStoredKey();
    activeKey = null;
    setKey(null);
    setRemembered(false);
  }, []);

  const value = useMemo(
    () => ({ mode, key, remembered, saveKey, clearKey }),
    [mode, key, remembered, saveKey, clearKey],
  );

  return <ByokContext.Provider value={value}>{children}</ByokContext.Provider>;
}
