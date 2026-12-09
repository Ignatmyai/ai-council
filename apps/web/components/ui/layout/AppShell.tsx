"use client";

import { ReactNode, useCallback, useState } from "react";
import Sidebar from "./Sidebar";
import Topbar from "./Topbar";
import { ByokProvider } from "@/components/byok/byok-client";
import { ByokGate } from "@/components/byok/ByokGate";
import { installDemoApi } from "@/components/demo/demo-api";
import { DEMO_BANNER_TEXT, DEMO_MODE } from "@/lib/demo/mode";

// pages-demo: in the demo build the recorded answers replace /api/* before any component asks.
if (DEMO_MODE) installDemoApi();

type Props = {
  children: ReactNode;
};

// Below 760 px the sidebar is hidden and opens over the page from the "Меню" button in the topbar.
export default function AppShell({ children }: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);

  return (
    <ByokProvider>
    <div className="flex h-screen bg-zinc-950 font-sans text-white antialiased">
      <Sidebar open={menuOpen} onClose={closeMenu} />

      <div className="flex flex-1 flex-col overflow-hidden max-[759px]:min-w-0">
        <Topbar menuOpen={menuOpen} onMenuClick={() => setMenuOpen(true)} />

        <main className="flex-1 overflow-auto p-4 min-[760px]:p-8">
          {DEMO_MODE ? (
            <p
              role="note"
              data-testid="demo-banner"
              className="mx-auto mb-6 max-w-6xl rounded-2xl border border-amber-500/25 bg-amber-500/10 p-4 text-sm leading-6 text-amber-100"
            >
              {DEMO_BANNER_TEXT}
            </p>
          ) : null}
          <ByokGate>{children}</ByokGate>
        </main>
      </div>
    </div>
    </ByokProvider>
  );
}
