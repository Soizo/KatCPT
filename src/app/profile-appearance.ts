/** Profile appearance follow-by-reference rules (pure).
 *
 * Followers keep `appearanceSourceId` only; YAML omits theme/fonts/language/
 * shortcuts for linked profiles so values are never duplicated. Linking never
 * forms cycles; unlinking and source deletion copy current resolved values. */

import type { Prefs, Profile } from "./user-data-schema";

export const APPEARANCE_FIELDS = [
  "theme",
  "fonts",
  "language",
  "shortcuts",
] as const;

export const wouldFollowCycle = (
  profiles: Pick<Profile, "id" | "prefs">[],
  followerId: string,
  sourceId: string,
): boolean => {
  let cursor: string | undefined = sourceId;
  const seen = new Set<string>();
  while (cursor) {
    if (cursor === followerId || seen.has(cursor)) return true;
    seen.add(cursor);
    cursor = profiles.find((p) => p.id === cursor)?.prefs.appearanceSourceId;
  }
  return false;
};

export const isValidFollowTarget = (
  profiles: Pick<Profile, "id" | "prefs">[],
  followerId: string,
  sourceId: string,
): boolean =>
  sourceId !== followerId &&
  profiles.some((p) => p.id === sourceId) &&
  !wouldFollowCycle(profiles, followerId, sourceId);

/** Drop dangling, self and cyclic links. Removing edges from a functional
 * graph never creates a cycle, so one pass is provably sufficient. */
export const sanitizeAppearanceLinks = (profiles: Profile[]): Profile[] => {
  const working = profiles.map((p) => {
    const link = p.prefs.appearanceSourceId;
    if (link && (link === p.id || !profiles.some((s) => s.id === link))) {
      const prefs = { ...p.prefs };
      delete prefs.appearanceSourceId;
      return { ...p, prefs };
    }
    return p;
  });
  for (let i = 0; i < working.length; i++) {
    const profile = working[i]!;
    const link = profile.prefs.appearanceSourceId;
    if (link && !isValidFollowTarget(working, profile.id, link)) {
      const prefs = { ...profile.prefs };
      delete prefs.appearanceSourceId;
      working[i] = { ...profile, prefs };
    }
  }
  return working;
};

/** Effective prefs with followed appearance fields substituted from source.
 * `appearanceSourceId` stays on the result so the UI knows the link state. */
export const resolveProfilePrefs = (
  profile: Profile,
  profiles: Profile[],
): Prefs => {
  const prefs = { ...profile.prefs };
  const link = prefs.appearanceSourceId;
  if (!link || !isValidFollowTarget(profiles, profile.id, link)) {
    delete prefs.appearanceSourceId;
    return prefs;
  }
  const source = profiles.find((p) => p.id === link)!;
  const sourceResolved = resolveProfilePrefs(source, profiles);
  return {
    ...prefs,
    theme: sourceResolved.theme,
    fonts: sourceResolved.fonts,
    language: sourceResolved.language,
    shortcuts: sourceResolved.shortcuts,
    appearanceSourceId: link,
  };
};

/** Merge an incoming writePrefs payload into stored prefs: while linked,
 * keep local stored appearance values (YAML omits them) and never copy
 * resolved values over local ones; unlinking stores concrete values. */
export const storedPrefsForWrite = (
  profile: Profile,
  next: Prefs,
  profiles: Profile[],
): Prefs => {
  const link = next.appearanceSourceId;
  if (link && isValidFollowTarget(profiles, profile.id, link)) {
    return {
      ...next,
      theme: profile.prefs.theme,
      fonts: profile.prefs.fonts,
      language: profile.prefs.language,
      shortcuts: profile.prefs.shortcuts,
      appearanceSourceId: link,
    };
  }
  const stored = { ...next };
  delete stored.appearanceSourceId;
  return stored;
};

/** Serialize prefs for YAML; linked profiles store only the reference. */
export const prefsForYaml = (prefs: Prefs): Record<string, unknown> => {
  const out: Record<string, unknown> = { ...prefs };
  if (prefs.appearanceSourceId) {
    for (const key of APPEARANCE_FIELDS) delete out[key];
  } else {
    delete out.appearanceSourceId;
  }
  return out;
};

/** Before removing `removedId`, detach every follower while retaining its
 * current resolved appearance values as concrete local values. */
export const detachFollowersOf = (
  profiles: Profile[],
  removedId: string,
): Profile[] =>
  profiles.map((profile) => {
    if (profile.prefs.appearanceSourceId !== removedId) return profile;
    const resolved = resolveProfilePrefs(profile, profiles);
    const prefs: Prefs = {
      ...profile.prefs,
      theme: resolved.theme,
      fonts: resolved.fonts,
      language: resolved.language,
      shortcuts: resolved.shortcuts,
    };
    delete prefs.appearanceSourceId;
    return { ...profile, prefs };
  });
