import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import { briefCacheKey } from "./cache-key";
import { atomicRename } from "@/lib/atomic-rename";
import { dataRoot } from "@/lib/byok/visitor-context";

export type BriefRoleProgress = {
  roleId: string;
  roleName: string;
  status: "running" | "completed" | "failed";
};

export type BriefProgress = {
  total: number;
  completed: number;
  roles: BriefRoleProgress[];
  startedAt: string;
};

const briefProgressDirectory = (): string => path.join(
  dataRoot(),
  "brief-progress",
);

function progressPath(sourceText: string): string {
  return path.join(
    briefProgressDirectory(),
    `${briefCacheKey(sourceText)}.json`,
  );
}

function isMissingFile(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "ENOENT"
  );
}

// Writes AND the final clear of one brief's progress file are queued in-process: the 5 roles
// finish almost together and parallel renames onto the same target fail on Windows
// (EPERM/ENOENT). The tmp name is unique as well (fix-engine). fix-flaky: the clear
// used to run outside the queue, so its unlink raced the still-pending fire-and-forget writes
// (rename failed, or a write after the unlink left the file behind); a short foreign lock
// (antivirus/indexer) is retried by atomicRename on Windows.
const writeQueues: Map<string, Promise<void>> = new Map();

async function enqueue(
  targetPath: string,
  task: () => Promise<void>,
): Promise<void> {
  const previous = writeQueues.get(targetPath) ?? Promise.resolve();
  const current = previous.then(task);

  writeQueues.set(targetPath, current);

  try {
    await current;
  } finally {
    if (writeQueues.get(targetPath) === current) {
      writeQueues.delete(targetPath);
    }
  }
}

export async function writeProgress(
  sourceText: string,
  progress: BriefProgress,
): Promise<void> {
  const targetPath = progressPath(sourceText);

  await enqueue(targetPath, async () => {
    try {
      await mkdir(path.dirname(targetPath), { recursive: true });
      const tmpPath = `${targetPath}.${process.pid}.${randomUUID()}.tmp`;
      await writeFile(tmpPath, JSON.stringify(progress), "utf8");
      await atomicRename(tmpPath, targetPath);
    } catch (error) {
      console.warn("Brief progress write failed:", error);
    }
  });
}

export async function readProgressByKey(
  key: string,
): Promise<BriefProgress | null> {
  try {
    const raw = await readFile(
      path.join(briefProgressDirectory(), `${key}.json`),
      "utf8",
    );
    return JSON.parse(raw) as BriefProgress;
  } catch (error) {
    if (isMissingFile(error)) return null;
    console.warn("Brief progress read failed:", error);
    return null;
  }
}

export async function clearProgress(sourceText: string): Promise<void> {
  const targetPath = progressPath(sourceText);

  await enqueue(targetPath, async () => {
    try {
      await unlink(targetPath);
    } catch (error) {
      if (!isMissingFile(error)) {
        console.warn("Brief progress clear failed:", error);
      }
    }
  });
}
