import { hashRequest } from "../collection/hash.js";
import type { ExistingRequestFile } from "../collection/scan.js";

/** True if the file on disk holds only what sync generated (CONTEXT.md "Orphaned request"). */
export function isUnedited(entry: ExistingRequestFile): boolean {
  return entry.generatedHash === hashRequest(entry.request);
}
