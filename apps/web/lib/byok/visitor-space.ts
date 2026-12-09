// Per-visitor working space for byok mode (byok).
//
// The engine keeps working data on disk: Round 1/2 snapshots (needed for retries), caches of the
// brief / comparison / final decision (keyed by the TEXT), duplicate claims, the per-council budget
// ledger, the visitor's cases. In owner mode that is one shared <cwd>/.data. In byok a shared folder
// would leak between visitors (same text -> someone else's cached result), so every visitor gets
//   <cwd>/.data/byok/<spaceId>/   spaceId = HMAC-SHA256(server salt, key), first 32 hex chars.
// The key itself is never written: only its HMAC names the folder, and without the salt the HMAC
// cannot be checked against a guessed key.
// Lifetime: every request touches <space>/.last-used; spaces not used for COUNCIL_BYOK_TTL_HOURS
// (default 24) are deleted by a sweep that runs at most every 10 minutes on byok requests.
// Salt: COUNCIL_BYOK_SALT, else a random salt kept in <cwd>/.data/byok/.salt (created once).
import { createHmac, randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import type { VisitorContext } from "@/lib/byok/visitor-context";

const DEFAULT_TTL_HOURS = 24;
const SWEEP_EVERY_MS = 10 * 60 * 1000;
const LAST_USED_FILE = ".last-used";

export function byokRoot(): string {
  return path.join(process.cwd(), ".data", "byok");
}

export function spaceTtlMs(): number {
  const hours = Number(process.env.COUNCIL_BYOK_TTL_HOURS);

  return (
    (Number.isFinite(hours) && hours > 0 ? hours : DEFAULT_TTL_HOURS) *
    60 *
    60 *
    1000
  );
}

let cachedSalt: { root: string; salt: string } | null = null;

async function serverSalt(): Promise<string> {
  const fromEnv = process.env.COUNCIL_BYOK_SALT?.trim();

  if (fromEnv) {
    return fromEnv;
  }

  const root = byokRoot();

  if (cachedSalt?.root === root) {
    return cachedSalt.salt;
  }

  const saltPath = path.join(root, ".salt");
  await mkdir(root, { recursive: true });

  try {
    await writeFile(saltPath, randomBytes(32).toString("hex"), {
      flag: "wx",
      mode: 0o600,
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
      throw error;
    }
  }

  const salt = (await readFile(saltPath, "utf8")).trim();
  cachedSalt = { root, salt };
  return salt;
}

export async function spaceIdForKey(apiKey: string): Promise<string> {
  return createHmac("sha256", await serverSalt())
    .update(apiKey)
    .digest("hex")
    .slice(0, 32);
}

let lastSweepAt = 0;

// Deletes spaces whose .last-used is older than the TTL. Never throws.
export async function sweepExpiredSpaces(now = Date.now()): Promise<number> {
  const root = byokRoot();
  const ttl = spaceTtlMs();
  let removed = 0;
  let entries: string[];

  try {
    entries = await readdir(root);
  } catch {
    return 0;
  }

  for (const entry of entries) {
    if (!/^[a-f0-9]{32}$/.test(entry)) {
      continue;
    }

    const dir = path.join(root, entry);

    try {
      const info = await stat(path.join(dir, LAST_USED_FILE)).catch(() =>
        stat(dir),
      );

      if (now - info.mtimeMs > ttl) {
        await rm(dir, { recursive: true, force: true });
        removed += 1;
      }
    } catch {
      // A space that vanished meanwhile or cannot be read: skip it.
    }
  }

  return removed;
}

export async function openVisitorSpace(
  apiKey: string,
): Promise<VisitorContext> {
  const spaceId = await spaceIdForKey(apiKey);
  const dataDir = path.join(byokRoot(), spaceId);

  await mkdir(dataDir, { recursive: true });
  await writeFile(
    path.join(dataDir, LAST_USED_FILE),
    new Date().toISOString(),
  );

  if (Date.now() - lastSweepAt > SWEEP_EVERY_MS) {
    lastSweepAt = Date.now();
    void sweepExpiredSpaces();
  }

  return { apiKey, spaceId, dataDir };
}
