/** The store's shared in-memory state: the document cache, the failure flags
 * and the listener set every store module reads or wakes. */

import { seed } from "./defaults";
import type { Agent, Profile, UserData } from "./user-data-schema";

/** In-memory copy, loaded before the first render; writes flow through it. */
let cache: UserData = seed();

export const readUserData = (): UserData => cache;

/** Only the load and write paths replace the cache; readers never mutate it. */
export const setCache = (next: UserData) => {
  cache = next;
};

/** Views that mirror document state (e.g. the active agent) re-read on write. */
const listeners = new Set<() => void>();
export const subscribeUserData = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export const emit = () => listeners.forEach((listener) => listener());

/** True when the file exists but could not be read; the UI surfaces it. */
let loadFailed = false;
export const userDataLoadFailed = () => loadFailed;
export const setLoadFailed = (failed: boolean) => {
  loadFailed = failed;
};

/** True when the latest write attempt failed; the UI surfaces it. */
let saveFailed = false;
export const userDataSaveFailed = () => saveFailed;
export const setSaveFailed = (failed: boolean) => {
  if (saveFailed === failed) return;
  saveFailed = failed;
  emit();
};

/** Per-webview active profile override: chat windows and Settings each bind
 * their own Profile without rewriting stored `activeProfileId` (the cold-start
 * default for the main window). Null follows stored `activeProfileId`. */
let localProfileId: string | null = null;

export const currentLocalProfileId = (): string | null => localProfileId;

export const setLocalProfileId = (id: string | null): void => {
  localProfileId = id;
};

export const activeProfile = (data: UserData): Profile =>
  data.profiles.find(
    (p) => p.id === (localProfileId ?? data.activeProfileId),
  ) ??
  data.profiles.find((p) => p.id === data.activeProfileId) ??
  data.profiles[0];

export const profileIdForAgent = (data: UserData, agentId: string): string =>
  data.profiles.find((p) => p.agents.some((a) => a.id === agentId))?.id ??
  activeProfile(data).id;

/** Writers build a new tree instead of mutating the cache: writeUserData
 * diffs next against cache, so an in-place mutation would always look like
 * a no-op and silently drop the write. */
export const updateActiveProfile = (
  data: UserData,
  update: (profile: Profile) => Profile,
): UserData => {
  const active = activeProfile(data);
  return {
    ...data,
    profiles: data.profiles.map((p) => (p.id === active.id ? update(p) : p)),
  };
};

export const findAgent = (data: UserData, agentId: string): Agent | undefined =>
  activeProfile(data).agents.find((a) => a.id === agentId);
