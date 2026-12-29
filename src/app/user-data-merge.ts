/** Pure three-way merge of `user-data.yaml` snapshots after a native CAS
 * conflict. Disjoint changes merge cleanly; deletions win only when the other
 * side did not edit the same item (an edit on disk is never lost to a blind
 * stale delete). */

import { normalize, type UserData } from "./user-data-schema";

const jsonEq = (a: unknown, b: unknown): boolean =>
  JSON.stringify(a === undefined ? null : a) ===
  JSON.stringify(b === undefined ? null : b);

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isEntityArray = (v: unknown): v is { id: string }[] =>
  Array.isArray(v) &&
  v.every((item) => isPlainObject(item) && typeof item.id === "string");

const mergeEntityArrays = (
  base: { id: string }[] | undefined,
  local: { id: string }[],
  disk: { id: string }[],
): { id: string }[] => {
  const bm = new Map((base ?? []).map((item) => [item.id, item]));
  const lm = new Map(local.map((item) => [item.id, item]));
  const dm = new Map(disk.map((item) => [item.id, item]));
  const res = new Map<string, unknown>();
  const orderedIds: string[] = [];
  const seen = new Set<string>();
  for (const item of [...local, ...disk]) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    orderedIds.push(item.id);
  }

  for (const id of orderedIds) {
    const bHas = bm.has(id);
    const lHas = lm.has(id);
    const dHas = dm.has(id);
    if (!bHas) {
      if (lHas && dHas)
        res.set(id, mergeValue(undefined, lm.get(id), dm.get(id)));
      else if (lHas) res.set(id, lm.get(id));
      else if (dHas) res.set(id, dm.get(id));
      continue;
    }
    const lChanged = lHas && !jsonEq(lm.get(id), bm.get(id));
    const dChanged = dHas && !jsonEq(dm.get(id), bm.get(id));
    if (!lHas && !dHas) continue;
    if (!lHas) {
      // Local deleted: clean unless disk edited it; edits win over deletes.
      if (dChanged) res.set(id, mergeValue(bm.get(id), undefined, dm.get(id)));
      continue;
    }
    if (!dHas) {
      if (lChanged) res.set(id, mergeValue(bm.get(id), lm.get(id), undefined));
      continue;
    }
    if (!lChanged) {
      res.set(id, dm.get(id));
      continue;
    }
    if (!dChanged) {
      res.set(id, lm.get(id));
      continue;
    }
    res.set(id, mergeValue(bm.get(id), lm.get(id), dm.get(id)));
  }

  return orderedIds
    .filter((id) => res.has(id))
    .map((id) => res.get(id) as { id: string });
};

export const mergeValue = (
  base: unknown,
  local: unknown,
  disk: unknown,
): unknown => {
  if (local === undefined) return disk;
  if (disk === undefined) return local;
  if (isEntityArray(local) && isEntityArray(disk)) {
    const bArr = Array.isArray(base)
      ? (base as { id: string }[]).filter(
          (item) => isPlainObject(item) && typeof item.id === "string",
        )
      : undefined;
    return mergeEntityArrays(bArr, local, disk);
  }
  if (isPlainObject(local) && isPlainObject(disk)) {
    const bObj = isPlainObject(base) ? base : {};
    const out: Record<string, unknown> = {};
    const keys = new Set([...Object.keys(local), ...Object.keys(disk)]);
    for (const key of keys) {
      const lHas = key in local;
      const dHas = key in disk;
      const bHas = key in bObj;
      if (!bHas) {
        const value =
          lHas && dHas
            ? mergeValue(undefined, local[key], disk[key])
            : lHas
              ? local[key]
              : disk[key];
        if (value !== undefined) out[key] = value;
        continue;
      }
      const lChanged = lHas && !jsonEq(local[key], bObj[key]);
      const dChanged = dHas && !jsonEq(disk[key], bObj[key]);
      if (!lHas && !dHas) continue;
      if (!lHas) {
        if (dChanged) out[key] = mergeValue(bObj[key], undefined, disk[key]);
        continue;
      }
      if (!dHas) {
        if (lChanged) out[key] = mergeValue(bObj[key], local[key], undefined);
        continue;
      }
      if (!lChanged) {
        out[key] = disk[key];
        continue;
      }
      if (!dChanged) {
        out[key] = local[key];
        continue;
      }
      const value = mergeValue(bObj[key], local[key], disk[key]);
      if (value !== undefined) out[key] = value;
    }
    return out;
  }
  if (jsonEq(local, base)) return disk;
  return local;
};

export const mergeUserDataThreeWay = (
  base: UserData,
  local: UserData,
  disk: UserData,
): UserData => {
  const merged = mergeValue(base, local, disk) as UserData;
  // profileTrash items are keyed by profile.id rather than a top-level id.
  if (local.profileTrash || disk.profileTrash || base.profileTrash) {
    const toKeyed = (list?: UserData["profileTrash"]) =>
      (list ?? []).map((entry) => ({ ...entry, id: entry.profile.id }));
    const keyed = mergeEntityArrays(
      toKeyed(base.profileTrash),
      toKeyed(local.profileTrash),
      toKeyed(disk.profileTrash),
    ) as ({ id: string } & NonNullable<UserData["profileTrash"]>[number])[];
    const trash = keyed.map(({ id: _id, ...entry }) => entry);
    if (trash.length) merged.profileTrash = trash;
    else delete merged.profileTrash;
  }
  return normalize(merged);
};
