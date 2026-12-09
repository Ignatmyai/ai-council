"use client";

// byok mode without a key: the main screen shows "Вставьте свой ключ OpenRouter" instead of the
// question form, so a council cannot be started without a key (byok). Other pages (History
// lives in the browser) stay open. owner mode and the time before /api/config answers: as before.
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { useByok } from "@/components/byok/byok-client";
import { KeyScreen } from "@/components/byok/KeyScreen";

export function ByokGate({ children }: { children: ReactNode }) {
  const { mode, key } = useByok();
  const pathname = usePathname();

  if (mode === "byok" && !key && pathname === "/") {
    return <KeyScreen />;
  }

  return <>{children}</>;
}
