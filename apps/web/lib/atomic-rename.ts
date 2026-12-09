// rename() for the "write tmp -> rename onto target" saves of the JSON stores (fix-flaky).
//
// On Windows a rename onto a file fails with EPERM / EACCES / EBUSY while another handle holds
// the target or the fresh tmp file for a moment (antivirus, search indexer, a reader without
// FILE_SHARE_DELETE, a target that is still "delete pending"). The lock is short, so the save
// is retried a few times with a growing pause (about 1 s in total), the same idea as
// graceful-fs (fs.rename on win32) and write-file-atomic; no dependency is added for that.
// On Linux (the live server) rename is atomic and is called exactly once, as before.
import { rename } from "node:fs/promises";

const RETRY_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);
// 10 + 20 + 40 + 80 + 160 + 320 + 400 = 1030 ms at most.
const DELAYS_MS = [10, 20, 40, 80, 160, 320, 400];

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error
    ? String((error as { code?: unknown }).code)
    : undefined;
}

export async function atomicRename(
  fromPath: string,
  toPath: string,
): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(fromPath, toPath);
      return;
    } catch (error) {
      const retry =
        process.platform === "win32" &&
        attempt < DELAYS_MS.length &&
        RETRY_CODES.has(errorCode(error) ?? "");
      if (!retry) throw error;
      await new Promise((resolve) => setTimeout(resolve, DELAYS_MS[attempt]));
    }
  }
}
