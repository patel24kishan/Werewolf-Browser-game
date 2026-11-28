// Types for select.mjs (plain JavaScript so CI runs it with no build step).

export declare const MAX_ROOM_IDLE_MS: number;
export declare const MAX_GUEST_AGE_MS: number;
export declare const FUTURE_TOLERANCE_MS: number;

export declare function newestActivity(room: unknown, nowMs: number): number | null;
export declare function staleRooms(rooms: unknown, nowMs: number, maxIdleMs?: number): string[];
export declare function liveUserIds(rooms: unknown, staleCodes?: Iterable<string>): Set<string>;
export declare function staleGuests(users: unknown, liveIds: Set<string>, nowMs: number, maxAgeMs?: number): string[];
