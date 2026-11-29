/**
 * Werewolf Companion networking: the `RoomBackend` interface, the in-memory
 * and Firebase backends, room codes, room creation and the room service.
 */
export type { DisconnectHandle, RoomBackend, Unsubscribe } from './RoomBackend';
export { BackendError, BackendNotConfiguredError, type BackendErrorCode } from './errors';
export { FirebaseBackend, type FirebaseBackendOptions, type FirebaseConfig } from './FirebaseBackend';
export {
  DEFAULT_CHANNEL_NAME,
  GUEST_ID_STORAGE_KEY,
  MemoryBackend,
  type BroadcastChannelLike,
  type LockManagerLike,
  type MemoryBackendOptions,
  type StorageLike,
} from './MemoryBackend';
export {
  ALPHABET,
  ROOM_CODE_LENGTH,
  ROOM_CODE_PATTERN,
  isRoomCode,
  joinUrl,
  newRoomCode,
  type RandomBytes,
} from './roomCode';
export { CREATE_ROOM_ATTEMPTS, RoomCodeUnavailableError, createRoom, type CreateRoomOptions } from './createRoom';
export {
  cryptoRng,
  openRoom,
  type DispatchResult,
  type OpenRoomOptions,
  type Room,
  type RoomAction,
  type RoomError,
  type RoomErrorCode,
  type RoomView,
} from './room';
export {
  HOST_ONLY_SECTIONS,
  MAX_REVEAL_VICTIMS,
  META_ACTIVITY_FIELD,
  META_HOST_ONLINE_FIELD,
  PLAYER_ACTIVITY_FIELD,
  ROOM_SECTIONS,
  THIEF_FIELDS,
  THIEF_TURN_SECTIONS,
  metaFieldPath,
  metaHostOnlinePath,
  metaLastActivePath,
  playerLastSeenPath,
  nightKilledPath,
  nightLockedPath,
  playerEntryPath,
  playerFieldPath,
  roomRoot,
  sectionPath,
  thiefFieldPath,
  type PerPlayerSection,
  type PlayerField,
  type RoomSection,
  type ThiefField,
} from './paths';
export { buildRoomState, diffRoomState, encodeDeal, encodeReveal, parseDeal, parseHostOnline, parseReveal, type RawRoom } from './roomData';
export { SERVER_TIMESTAMP, isServerTimestamp, parsePath, type JsonValue } from './tree';
export { getBackend, getVisitCounter, readFirebaseConfig } from './backend';
export { VISITS_PATH, parseVisitCount, type VisitCounter } from './stats';
