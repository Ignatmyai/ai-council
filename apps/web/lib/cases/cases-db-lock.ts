// One in-process write lock for .data/cases.json (fix-engine).
// case-store.ts (createCase/updateCase) and case-run-store.ts
// (saveCouncilRun) both read-modify-write the same file; they must queue
// behind the SAME lock, otherwise one change overwrites the other.
// The queue lives on globalThis so that every bundled copy of this module
// (Next route chunks, vi.resetModules in tests) shares it inside one process.

const LOCK_KEY = Symbol.for("my-ai-council.cases-db-write-lock");

type LockHolder = {
  [LOCK_KEY]?: Promise<void>;
};

export async function withCasesDatabaseLock<T>(
  task: () => Promise<T>,
): Promise<T> {
  const holder = globalThis as LockHolder;
  const previous = holder[LOCK_KEY] ?? Promise.resolve();

  let release: (() => void) | undefined;

  holder[LOCK_KEY] = new Promise<void>((resolve) => {
    release = resolve;
  });

  await previous;

  try {
    return await task();
  } finally {
    release?.();
  }
}
