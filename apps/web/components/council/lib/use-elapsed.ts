// speed-visible: milliseconds since `startedAt`, ticking once a second in the browser
// (waiting screens: "прошло 0:42"). startedAt === null -> null.
import { useEffect, useState } from "react";

export function useElapsed(
  startedAt: number | null,
): number | null {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (startedAt === null) {
      return;
    }

    const timer = window.setInterval(
      () => setNow(Date.now()),
      1000,
    );

    return () => window.clearInterval(timer);
  }, [startedAt]);

  return startedAt === null
    ? null
    : Math.max(0, now - startedAt);
}
