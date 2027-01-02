import { promises as fs } from "node:fs";
import path from "node:path";
import { load } from "js-yaml";
import { hashContent } from "./hash.js";
import { readSyncState } from "./state.js";
import { parseYaml } from "./yaml.js";
import type { Environment, HttpRequest, SyncStateOperationEntry } from "./types.js";

export interface ExistingRequestFile extends SyncStateOperationEntry {
  operationId: string;
  request: HttpRequest;
  /** Where the state last saw the file, when it has been renamed since. */
  renamedFrom?: string;
}

export interface CollectionIndex {
  requests: Map<string, ExistingRequestFile>;
  /** Operations the state tracks whose file is gone, with the path it had. */
  missing: Map<string, string>;
  /** The sync state as it is on disk. */
  state: Record<string, SyncStateOperationEntry>;
}

/**
 * Builds the match-key index from the sync-state sidecar only — never from a field
 * inside the request files (see ADR-0002). An operationId not present here is invisible
 * to the rest of the pipeline; a request tracked in state but missing on disk is looked
 * up by its content (ADR-0003), and otherwise treated as gone, not fatal.
 */
export async function scanCollection(
  collectionDir: string,
  existingFiles: ExistingFilesSnapshot,
): Promise<CollectionIndex> {
  const state = await readSyncState(collectionDir);
  const requests = new Map<string, ExistingRequestFile>();
  const missing = new Map<string, string>();
  const tracked = new Set(Object.values(state.operations).map((entry) => entry.filePath));

  for (const [operationId, entry] of Object.entries(state.operations)) {
    const request = await readYamlIfExists<HttpRequest>(path.join(collectionDir, entry.filePath));
    if (request) {
      requests.set(operationId, { ...entry, operationId, request });
      continue;
    }

    const renamed = [...existingFiles.requests].filter(
      ([filePath, candidate]) => !tracked.has(filePath) && hashContent(candidate) === entry.contentHash,
    );
    const [match] = renamed;
    if (match && renamed.length === 1) {
      const [filePath, found] = match;
      requests.set(operationId, {
        ...entry,
        operationId,
        filePath,
        request: found,
        renamedFrom: entry.filePath,
      });
    } else {
      missing.set(operationId, entry.filePath);
    }
  }

  return { requests, missing, state: state.operations };
}

async function readYamlIfExists<T>(file: string): Promise<T | undefined> {
  try {
    return parseYaml<T>(await fs.readFile(file, "utf8"), file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}

const IGNORED_ROOT_ENTRIES = new Set(["environments", ".bruno-openapi-sync", "opencollection.yml"]);
const YAML_SUFFIX = ".yml";

export interface ExistingFilesSnapshot {
  /** Relative folder path ("" for root) -> basenames (w/o `.yml`) of request files present now. */
  fileNamesByFolder: Map<string, Set<string>>;
  /** Relative folder paths that already have a `folder.yml` on disk. */
  folderPaths: Set<string>;
  /** Relative file path -> every request file, tracked or not. */
  requests: Map<string, HttpRequest>;
  /** File name -> environment. */
  /** `null` for a file that cannot be parsed. */
  environments: Map<string, Environment | null>;
  maxRequestSeq: number;
  maxFolderSeq: number;
}

/**
 * Walks the collection directory for what actually exists on disk right now, regardless
 * of what sync state tracks. Used to keep a newly-created or moved file from colliding with
 * (and silently overwriting) an unrecognized hand-written file, to know which folders
 * already have a `folder.yml` so sync never rewrites one, and to continue the seq order.
 */
export async function scanExistingFiles(collectionDir: string): Promise<ExistingFilesSnapshot> {
  const snapshot: ExistingFilesSnapshot = {
    fileNamesByFolder: new Map(),
    folderPaths: new Set(),
    requests: new Map(),
    environments: new Map(),
    maxRequestSeq: 0,
    maxFolderSeq: 0,
  };
  await walk(collectionDir, "");
  await readEnvironments(path.join(collectionDir, "environments"));
  return snapshot;

  async function walk(absoluteDir: string, relativeFolder: string): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(absoluteDir, { withFileTypes: true });
    } catch {
      return;
    }

    const names = new Set<string>();
    snapshot.fileNamesByFolder.set(relativeFolder, names);
    for (const entry of entries) {
      if (relativeFolder === "" && IGNORED_ROOT_ENTRIES.has(entry.name)) continue;

      const absolute = path.join(absoluteDir, entry.name);
      const relative = path.posix.join(relativeFolder, entry.name);
      if (entry.isDirectory()) {
        await walk(absolute, relative);
      } else if (entry.name === "folder.yml") {
        snapshot.folderPaths.add(relativeFolder);
        const folder = await readUntracked<{ info?: { seq?: number } }>(absolute);
        snapshot.maxFolderSeq = Math.max(snapshot.maxFolderSeq, folder?.info?.seq ?? 0);
      } else if (entry.name.endsWith(YAML_SUFFIX)) {
        names.add(entry.name.slice(0, -YAML_SUFFIX.length));
        const request = await readUntracked<HttpRequest>(absolute);
        if (request?.info?.type !== "http") continue;
        snapshot.requests.set(relative, request);
        snapshot.maxRequestSeq = Math.max(snapshot.maxRequestSeq, request.info.seq ?? 0);
      }
    }
  }

  async function readEnvironments(dir: string): Promise<void> {
    let fileNames;
    try {
      fileNames = await fs.readdir(dir);
    } catch {
      return;
    }
    for (const fileName of fileNames) {
      const environment = await readUntracked<Environment>(path.join(dir, fileName));
      snapshot.environments.set(fileName, environment ?? null);
    }
  }

  /** A hand-written file sync cannot parse is none of its business. */
  async function readUntracked<T>(file: string): Promise<T | undefined> {
    try {
      return load(await fs.readFile(file, "utf8")) as T;
    } catch {
      return undefined;
    }
  }
}
