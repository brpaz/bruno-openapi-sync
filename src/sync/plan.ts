import type { Environment, Folder, HttpRequest, SyncStateOperationEntry } from "../collection/types.js";

export interface PlanCreate {
  operationId: string;
  filePath: string;
  request: HttpRequest;
}

export interface PlanUpdate {
  operationId: string;
  filePath: string;
  request: HttpRequest;
}

export interface PlanMove {
  operationId: string;
  fromPath: string;
  toPath: string;
}

export interface PlanDelete {
  operationId: string;
  filePath: string;
}

export interface PlanSkip {
  operationId: string;
  filePath: string;
  reason: string;
}

export interface PlanFolder {
  path: string;
  folder: Folder;
}

export interface PlanEnvironment {
  fileName: string;
  environment: Environment;
}

export interface SyncPlan {
  bootstrapCollection: { name: string } | null;
  folders: PlanFolder[];
  creates: PlanCreate[];
  /** Only the files whose content or location changes. */
  updates: PlanUpdate[];
  moves: PlanMove[];
  deletes: PlanDelete[];
  skips: PlanSkip[];
  warnings: string[];
  environments: PlanEnvironment[];
  /** The whole sync state after applying: one entry per request that stays. */
  state: Record<string, SyncStateOperationEntry>;
  /** Whether what the state records about the spec or the file paths differs. */
  stateChanged: boolean;
}

/** Whether applying the plan would change the collection. */
export function hasChanges(plan: SyncPlan): boolean {
  const changes = [plan.folders, plan.creates, plan.updates, plan.moves, plan.deletes, plan.environments];
  return plan.stateChanged || plan.bootstrapCollection !== null || changes.some((list) => list.length > 0);
}
