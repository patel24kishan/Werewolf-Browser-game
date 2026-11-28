// Types for run.mjs (plain JavaScript so CI runs it with no build step).

export declare const LIST_PAGE_SIZE: number;
export declare const DELETE_BATCH_SIZE: number;
export declare const DELETE_PAUSE_MS: number;

/** The slice of the Admin SDK `Database` the collector uses. */
export interface GcDatabase {
  ref(path: 'rooms'): {
    get(): Promise<{ val(): unknown }>;
    update(values: Record<string, null>): Promise<void>;
  };
}

/** The slice of the Admin SDK `Auth` the collector uses. */
export interface GcAuth {
  listUsers(maxResults: number, pageToken?: string): Promise<{ users: unknown[]; pageToken?: string }>;
  deleteUsers(uids: string[]): Promise<{ successCount: number; failureCount: number }>;
}

export interface GcResult {
  staleRooms: string[];
  guestsScanned: number;
  staleGuests: number;
  guestsDeleted: number;
  guestFailures: number;
}

export declare function runGc(options: {
  db: GcDatabase;
  auth: GcAuth;
  now?: number;
  dryRun?: boolean;
  log?: (line: string) => void;
  pause?: (ms: number) => Promise<void>;
}): Promise<GcResult>;

export declare function checkDatabaseUrl(value: unknown): string | null;
export declare function safeMessage(error: unknown, secrets?: unknown[]): string;
