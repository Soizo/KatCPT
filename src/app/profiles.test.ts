/** Independent Profiles end-to-end against a profile-aware disk mock: isolated
 * folders/sessions/keys per Profile, per-webview Profile binding, Trash key
 * retention and Restore fidelity, key-first delete ordering on failure,
 * appearance follow and cross-webview CAS write-set merge. */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { parse, stringify as stringifyYaml } from "yaml";
import {
  createProfile,
  currentProfileId,
  deleteProfile,
  deleteTrashedProfileForever,
  getProviderKey,
  initUserData,
  listProfiles,
  providerKeyRef,
  readPrefs,
  readProfileSessions,
  readProfileTrash,
  readUserData,
  restoreProfileFromTrash,
  setAppearanceFollow,
  setDefaultProfileId,
  setLocalProfileId,
  setProviderKey,
  switchLocalProfile,
  writeAgents,
  writePrefs,
  writeProviders,
  writeSessionMeta,
  type Profile,
} from "./user-data";
import { DEFAULT_AGENT_TOOLS } from "./defaults";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({
  emit: vi.fn(async () => {}),
  listen: vi.fn(async () => () => {}),
}));

const mockInvoke = vi.mocked(invoke);

let yamlDoc: string | null = null;
let agentDisk: Map<string, string>;
let sessionDisk: Map<string, string>;
let folderSet: Set<string>;
let keychain: Map<string, string>;
let failRemoveKeys: Set<string>;
let beforeStoreWrite: (() => void) | null;

const liveRoot = (pid: string) => `live:${pid}`;
const trashRoot = (pid: string) => `trash:${pid}`;

const rekeyPrefix = (
  map: Map<string, string>,
  fromPrefix: string,
  toPrefix: string,
) => {
  for (const [key, value] of [...map.entries()]) {
    if (key.startsWith(fromPrefix)) {
      map.delete(key);
      map.set(toPrefix + key.slice(fromPrefix.length), value);
    }
  }
};

const hasPrefix = (map: Map<string, string>, prefix: string) =>
  [...map.keys()].some((k) => k.startsWith(prefix));

const mockBackend = async (
  cmd: string,
  rawArgs?: unknown,
): Promise<unknown> => {
  const a = (rawArgs ?? {}) as Record<string, unknown>;
  const pid = (a.profile as string | undefined) ?? "default";
  const agent = a.agent as string;
  const name = a.name as string;
  const session = a.session as string;
  const aKey = `${liveRoot(pid)}/${agent}/${name}`;
  const sPrefix = `${liveRoot(pid)}/${agent}/${session}/`;
  const sKey = `${sPrefix}${name}`;

  switch (cmd) {
    case "load_user_data":
      return yamlDoc;
    case "save_user_store": {
      if (beforeStoreWrite) {
        const hook = beforeStoreWrite;
        beforeStoreWrite = null;
        hook();
      }
      const expected = (a.expectedYaml as string | null) ?? null;
      if (yamlDoc !== expected) return false;
      folderSet.add(liveRoot("default"));
      for (const f of (a.files ?? []) as {
        profile?: string;
        agent: string;
        name: string;
        contents: string | null;
      }[]) {
        const fpid = f.profile ?? "default";
        const fkey = `${liveRoot(fpid)}/${f.agent}/${f.name}`;
        folderSet.add(liveRoot(fpid));
        if (f.contents === null) agentDisk.delete(fkey);
        else agentDisk.set(fkey, f.contents);
      }
      for (const r of (a.removeAgents ?? []) as {
        profile?: string;
        agent: string;
      }[]) {
        const root = `${liveRoot(r.profile ?? "default")}/${r.agent}/`;
        for (const k of [...agentDisk.keys()])
          if (k.startsWith(root)) agentDisk.delete(k);
        for (const k of [...sessionDisk.keys()])
          if (k.startsWith(root)) sessionDisk.delete(k);
      }
      yamlDoc = a.contents as string;
      return true;
    }
    case "migrate_profile_folders":
      return null;
    case "load_agent_file":
      return agentDisk.get(aKey) ?? null;
    case "save_agent_file":
      folderSet.add(liveRoot(pid));
      agentDisk.set(aKey, a.contents as string);
      return null;
    case "remove_agent_file":
      agentDisk.delete(aKey);
      return null;
    case "remove_agent": {
      const root = `${liveRoot(pid)}/${agent}/`;
      for (const k of [...agentDisk.keys()])
        if (k.startsWith(root)) agentDisk.delete(k);
      for (const k of [...sessionDisk.keys()])
        if (k.startsWith(root)) sessionDisk.delete(k);
      return null;
    }
    case "rename_agent": {
      const from = `${liveRoot(pid)}/${a.from as string}/`;
      const to = `${liveRoot(pid)}/${a.to as string}/`;
      rekeyPrefix(agentDisk, from, to);
      rekeyPrefix(sessionDisk, from, to);
      return null;
    }
    case "list_sessions": {
      const rootPrefix = `live:${pid}/`;
      const found = new Set<string>();
      for (const key of sessionDisk.keys()) {
        if (!key.startsWith(rootPrefix) || !key.endsWith("/session.json"))
          continue;
        const rest = key.slice(rootPrefix.length);
        const parts = rest.split("/");
        if (parts.length === 3) found.add(`${parts[0]}\0${parts[1]}`);
      }
      return [...found].sort().map((pair) => pair.split("\0"));
    }
    case "load_session_file":
      return sessionDisk.get(sKey) ?? null;
    case "save_session_file":
      sessionDisk.set(sKey, a.contents as string);
      return null;
    case "append_session_file":
      sessionDisk.set(
        sKey,
        (sessionDisk.get(sKey) ?? "") + (a.contents as string),
      );
      return null;
    case "replace_session_file_if_unchanged":
      if (sessionDisk.get(sKey) !== (a.expected as string)) return false;
      sessionDisk.set(sKey, a.contents as string);
      return true;
    case "remove_session_file":
      sessionDisk.delete(sKey);
      return null;
    case "remove_session": {
      const root = `${liveRoot(pid)}/${agent}/${session}/`;
      for (const k of [...sessionDisk.keys()])
        if (k.startsWith(root)) sessionDisk.delete(k);
      return null;
    }
    case "move_profile_folder": {
      const profileId = a.profile as string;
      const toTrash = a.to_trash as boolean;
      const srcRoot = toTrash ? liveRoot(profileId) : trashRoot(profileId);
      const dstRoot = toTrash ? trashRoot(profileId) : liveRoot(profileId);
      const srcPrefix = `${srcRoot}/`;
      const dstPrefix = `${dstRoot}/`;
      if (
        folderSet.has(dstRoot) ||
        hasPrefix(agentDisk, dstPrefix) ||
        hasPrefix(sessionDisk, dstPrefix)
      )
        throw new Error(
          `profile folder destination already exists: ${profileId}`,
        );
      if (
        !folderSet.has(srcRoot) &&
        !hasPrefix(agentDisk, srcPrefix) &&
        !hasPrefix(sessionDisk, srcPrefix)
      ) {
        if (!toTrash) throw new Error("trashed profile folder is missing");
        folderSet.add(dstRoot);
        return null;
      }
      rekeyPrefix(agentDisk, srcPrefix, dstPrefix);
      rekeyPrefix(sessionDisk, srcPrefix, dstPrefix);
      folderSet.delete(srcRoot);
      folderSet.add(dstRoot);
      return null;
    }
    case "remove_profile_folder": {
      const baseRoot = a.trash
        ? trashRoot(a.profile as string)
        : liveRoot(a.profile as string);
      const rootPrefix = `${baseRoot}/`;
      folderSet.delete(baseRoot);
      for (const k of [...agentDisk.keys()])
        if (k.startsWith(rootPrefix)) agentDisk.delete(k);
      for (const k of [...sessionDisk.keys()])
        if (k.startsWith(rootPrefix)) sessionDisk.delete(k);
      return null;
    }
    case "list_legacy_sessions":
      return [];
    case "load_legacy_session_file":
      return null;
    case "move_legacy_session":
      return null;
    case "set_secret":
      keychain.set(a.reference as string, a.secret as string);
      return null;
    case "get_secret":
      return keychain.get(a.reference as string) ?? null;
    case "has_secret":
      return keychain.has(a.reference as string);
    case "remove_secret": {
      const ref = a.reference as string;
      if (failRemoveKeys.has(ref))
        throw new Error(`keychain denied removing ${ref}`);
      keychain.delete(ref);
      return null;
    }
    default:
      return null;
  }
};

const findProfile = (id: string): Profile => {
  const p = listProfiles().find((item) => item.id === id);
  if (!p) throw new Error(`Profile ${id} missing`);
  return p;
};

beforeEach(async () => {
  yamlDoc = null;
  agentDisk = new Map();
  sessionDisk = new Map();
  folderSet = new Set();
  keychain = new Map();
  failRemoveKeys = new Set();
  beforeStoreWrite = null;
  mockInvoke.mockReset();
  mockInvoke.mockImplementation(mockBackend);
  setLocalProfileId(null);
  await initUserData();
  await vi.waitFor(() => expect(yamlDoc).not.toBeNull());
});

describe("independent Profiles", () => {
  it("creates clean Profiles with fresh defaults, unique ids and isolated folders, providers and keys", async () => {
    expect(listProfiles().map((p) => p.id)).toEqual(["default"]);
    writeProviders([
      {
        id: "openai",
        name: "OpenAI",
        format: "openai",
        enabled: true,
        keyRef: providerKeyRef("openai"),
        models: [{ id: "gpt-x", enabled: true }],
      },
    ]);
    const defaultKeyRef = findProfile("default").providers[0]!.keyRef!;
    await setProviderKey(defaultKeyRef, "default-secret");
    await writeSessionMeta({
      id: "s-default",
      agentId: "kat",
      title: "Default session",
      createdAt: 10,
    });
    expect(
      sessionDisk.has(`${liveRoot("default")}/kat/s-default/session.json`),
    ).toBe(true);

    const work = await createProfile("Work");
    expect(work.id).not.toBe("default");
    expect(work.providers).toEqual([]);
    expect(work.agents).toHaveLength(1);
    expect(work.agents[0]?.name).toBe("Kat");
    expect(work.agents[0]?.id).not.toBe("kat");
    expect(work.agents[0]?.tools).toEqual(DEFAULT_AGENT_TOOLS);
    expect(work.prefs.search.sources).toEqual([
      { id: "exa", kind: "exa", enabled: true },
    ]);
    // Switching local window Profile changes only local reads, not default.
    expect(switchLocalProfile(work.id)).toBe(true);
    expect(currentProfileId()).toBe(work.id);
    expect(readUserData().activeProfileId).toBe("default");

    writeProviders([
      {
        id: "anthropic",
        name: "Anthropic",
        format: "anthropic",
        enabled: true,
        keyRef: `provider-${work.id}-anthropic`,
        models: [{ id: "claude-x", enabled: true }],
      },
    ]);
    const workKeyRef = providerKeyRef("anthropic");
    expect(workKeyRef).toBe(`provider-${work.id}-anthropic`);
    await setProviderKey(workKeyRef, "work-secret");

    expect(findProfile("default").providers.map((p) => p.id)).toEqual([
      "openai",
    ]);
    expect(findProfile(work.id).providers.map((p) => p.id)).toEqual([
      "anthropic",
    ]);
    expect(await getProviderKey(defaultKeyRef)).toBe("default-secret");
    expect(await getProviderKey(workKeyRef)).toBe("work-secret");

    // Work sessions live under Work's folder and never appear in Default's list.
    const workAgentId = work.agents[0]!.id;
    await writeSessionMeta({
      id: "s-work",
      agentId: workAgentId,
      title: "Work session",
      createdAt: 20,
    });
    expect(
      sessionDisk.has(
        `${liveRoot(work.id)}/${workAgentId}/s-work/session.json`,
      ),
    ).toBe(true);
    expect(readSessionsForCurrentWindow()).toEqual(["s-work"]);

    switchLocalProfile("default");
    expect(readSessionsForCurrentWindow()).toEqual(["s-default"]);
  });

  it("keeps Settings target Profile changes from moving chat windows or default Profile", async () => {
    const work = await createProfile("Work");
    setLocalProfileId("default");
    expect(currentProfileId()).toBe("default");

    // Settings target selector path: local-only switch + local prefs write.
    switchLocalProfile(work.id);
    writePrefs({ ...readPrefs(), theme: "dark" });
    expect(currentProfileId()).toBe(work.id);
    expect(readUserData().activeProfileId).toBe("default");

    // Chat window explicitly bound to default still has its own binding and light/system theme.
    setLocalProfileId("default");
    expect(currentProfileId()).toBe("default");
    expect(readPrefs().theme).toBe("system");
    expect(findProfile(work.id).prefs.theme).toBe("dark");
    await vi.waitFor(() => expect(yamlDoc).toContain(`id: ${work.id}`));
    const parsed = parse(yamlDoc!) as { activeProfileId: string };
    expect(parsed.activeProfileId).toBe("default");
  });

  it("moves Profile to Trash with keys kept by default and restores persona, sessions and working keys", async () => {
    const work = await createProfile("Work");
    const agentId = work.agents[0]!.id;
    switchLocalProfile(work.id);
    writeAgents({
      agents: [
        {
          ...work.agents[0]!,
          systemPrompt: "WORK PERSONA KEEP ME",
          reminder: "<system-reminder>keep</system-reminder>",
        },
      ],
      activeAgentId: agentId,
    });
    await vi.waitFor(() =>
      expect(agentDisk.get(`${liveRoot(work.id)}/${agentId}/system.txt`)).toBe(
        "WORK PERSONA KEEP ME",
      ),
    );
    const plannedKeyRef = `provider-${work.id}-anthropic`;
    writeProviders([
      {
        id: "anthropic",
        name: "Anthropic",
        format: "anthropic",
        enabled: true,
        keyRef: plannedKeyRef,
        models: [{ id: "m", enabled: true }],
      },
    ]);
    const keyRef = `provider-${work.id}-anthropic`;
    await setProviderKey(keyRef, "work-key-123");
    await writeSessionMeta({
      id: "s-work",
      agentId,
      title: "Important work chat",
      createdAt: 100,
    });

    switchLocalProfile("default");
    await deleteProfile(work.id, { deleteKeys: false });

    expect(listProfiles().some((p) => p.id === work.id)).toBe(false);
    expect(readProfileTrash()).toHaveLength(1);
    expect(readProfileTrash()[0]?.sessionCount).toBe(1);
    // Key and folder content are retained in Trash, not live root.
    expect(keychain.get(keyRef)).toBe("work-key-123");
    expect(folderSet.has(liveRoot(work.id))).toBe(false);
    expect(folderSet.has(`trash:${work.id}`)).toBe(true);

    await restoreProfileFromTrash(work.id);

    const restored = findProfile(work.id);
    expect(restored.agents[0]?.systemPrompt).toBe("WORK PERSONA KEEP ME");
    expect(restored.agents[0]?.reminder).toBe(
      "<system-reminder>keep</system-reminder>",
    );
    expect(restored.providers[0]?.keyRef).toBe(keyRef);
    // Key works immediately after Restore with no re-entry.
    expect(await getProviderKey(keyRef)).toBe("work-key-123");
    expect(keychain.get(keyRef)).toBe("work-key-123");
    // Folder files on disk were not overwritten by stubs.
    expect(agentDisk.get(`${liveRoot(work.id)}/${agentId}/system.txt`)).toBe(
      "WORK PERSONA KEEP ME",
    );
    expect(
      sessionDisk.has(`${liveRoot(work.id)}/${agentId}/s-work/session.json`),
    ).toBe(true);
    expect(readProfileSessions(work.id, agentId).map((s) => s.id)).toEqual([
      "s-work",
    ]);
    expect(readProfileTrash()).toEqual([]);
  });

  it("with keys checkbox checked, deletes keys before moving data and leaves Profile intact on key failure", async () => {
    const work = await createProfile("Work");
    switchLocalProfile(work.id);
    const keyRef = providerKeyRef("anthropic");
    writeProviders([
      {
        id: "anthropic",
        name: "Anthropic",
        format: "anthropic",
        enabled: true,
        keyRef,
        models: [{ id: "m", enabled: true }],
      },
    ]);
    switchLocalProfile("default");
    await vi.waitFor(() => expect(yamlDoc).toContain(keyRef));
    keychain.set(keyRef, "secret-to-delete");
    const yamlBefore = yamlDoc;

    failRemoveKeys.add(keyRef);
    await expect(deleteProfile(work.id, { deleteKeys: true })).rejects.toThrow(
      "keychain denied",
    );
    // Profile data and folder untouched on key failure.
    expect(listProfiles().some((p) => p.id === work.id)).toBe(true);
    expect(yamlDoc).toBe(yamlBefore);
    expect(readProfileTrash()).toEqual([]);
    expect(keychain.get(keyRef)).toBe("secret-to-delete");

    failRemoveKeys.clear();
    await deleteProfile(work.id, { deleteKeys: true });
    expect(listProfiles().some((p) => p.id === work.id)).toBe(false);
    expect(readProfileTrash()).toEqual([]);
    expect(keychain.has(keyRef)).toBe(false);
    expect(folderSet.has(liveRoot(work.id))).toBe(false);
  });

  it("cleans remaining keys when permanently deleting from Trash, after key removal succeeds", async () => {
    const work = await createProfile("Work");
    switchLocalProfile(work.id);
    const keyRef = providerKeyRef("anthropic");
    writeProviders([
      {
        id: "anthropic",
        name: "Anthropic",
        format: "anthropic",
        enabled: true,
        keyRef,
        models: [{ id: "m", enabled: true }],
      },
    ]);
    switchLocalProfile("default");
    await vi.waitFor(() => expect(yamlDoc).toContain(keyRef));
    keychain.set(keyRef, "keep-in-trash-key");
    await deleteProfile(work.id, { deleteKeys: false });
    expect(keychain.has(keyRef)).toBe(true);

    failRemoveKeys.add(keyRef);
    await expect(deleteTrashedProfileForever(work.id)).rejects.toThrow(
      "keychain denied",
    );
    expect(readProfileTrash()).toHaveLength(1);

    failRemoveKeys.clear();
    await deleteTrashedProfileForever(work.id);
    expect(readProfileTrash()).toEqual([]);
    expect(keychain.has(keyRef)).toBe(false);
    expect(folderSet.has(`trash:${work.id}`)).toBe(false);
  });

  it("follows appearance by reference in YAML, prevents cycles, unlinks with values and detaches on source delete", async () => {
    writePrefs({
      ...readPrefs(),
      theme: "dark",
      fonts: { ...readPrefs().fonts, mono: '"Work Mono", monospace' },
    });
    await vi.waitFor(() => expect(yamlDoc).toContain("mono:"));

    const work = await createProfile("Work");
    expect(setAppearanceFollow(work.id, "default")).toBe(true);
    await vi.waitFor(() =>
      expect(yamlDoc).toContain("appearanceSourceId: default"),
    );

    const rawParsed = parse(yamlDoc!) as {
      profiles: { id: string; prefs: Record<string, unknown> }[];
    };
    const workYaml = rawParsed.profiles.find((p) => p.id === work.id)!;
    expect(workYaml.prefs.appearanceSourceId).toBe("default");
    expect(workYaml.prefs).not.toHaveProperty("theme");
    expect(workYaml.prefs).not.toHaveProperty("fonts");
    expect(workYaml.prefs).not.toHaveProperty("language");
    expect(workYaml.prefs).not.toHaveProperty("shortcuts");

    switchLocalProfile(work.id);
    expect(readPrefs().theme).toBe("dark");
    expect(readPrefs().fonts.mono).toBe('"Work Mono", monospace');

    // Cycles and self-links rejected.
    expect(setAppearanceFollow("default", work.id)).toBe(false);
    expect(setAppearanceFollow("default", "default")).toBe(false);

    // Unlink copies current effective values into YAML.
    expect(setAppearanceFollow(work.id, null)).toBe(true);
    await vi.waitFor(() =>
      expect(findProfile(work.id).prefs.appearanceSourceId).toBeUndefined(),
    );
    expect(findProfile(work.id).prefs.theme).toBe("dark");
    expect(findProfile(work.id).prefs.fonts.mono).toBe(
      '"Work Mono", monospace',
    );

    // Link again, then delete source (default) -> follower detaches keeping dark.
    expect(setAppearanceFollow(work.id, "default")).toBe(true);
    // Give default non-deletable last-profile protection by first having >=2 profiles (we have 2: default + work).
    await deleteProfile("default", { deleteKeys: false });
    expect(findProfile(work.id).prefs.appearanceSourceId).toBeUndefined();
    expect(findProfile(work.id).prefs.theme).toBe("dark");
    expect(currentProfileId()).toBe(work.id);
  });

  it("merges concurrent webview writes on CAS conflict instead of clobbering disk state", async () => {
    const work = await createProfile("Work");
    await setDefaultProfileId("default");

    // Simulate another webview adding a provider on Default right before our
    // local write lands; our local write changes Work's theme.
    beforeStoreWrite = () => {
      const current = parse(yamlDoc!) as Record<string, unknown>;
      const profiles = current.profiles as {
        id: string;
        providers?: unknown[];
      }[];
      const def = profiles.find((p) => p.id === "default")!;
      def.providers = [
        {
          id: "external-provider",
          name: "External",
          format: "openai-compatible",
          baseUrl: "https://external.example.test/v1",
          enabled: true,
          models: [{ id: "m1", enabled: true }],
        },
      ];
      yamlDoc = stringifyYaml(current);
    };

    const nextWork = {
      ...findProfile(work.id),
      prefs: { ...findProfile(work.id).prefs, theme: "dark" as const },
    };
    switchLocalProfile(work.id);
    writePrefs(nextWork.prefs);

    await vi.waitFor(() => {
      const parsed = parse(yamlDoc!) as {
        profiles: {
          id: string;
          prefs: { theme?: string };
          providers?: { id: string }[];
        }[];
      };
      const def = parsed.profiles.find((p) => p.id === "default")!;
      const w = parsed.profiles.find((p) => p.id === work.id)!;
      expect(def.providers?.map((p) => p.id)).toEqual(["external-provider"]);
      expect(w.prefs.theme).toBe("dark");
    });
  });
});

const readSessionsForCurrentWindow = () => {
  const p = readUserData();
  const activeId = currentProfileId();
  const profile = p.profiles.find((item) => item.id === activeId)!;
  const ids = profile.agents.flatMap((a) =>
    readProfileSessions(activeId, a.id).map((s) => s.id),
  );
  return [...new Set(ids)].sort();
};

describe("readPrefs snapshot stability for useSyncExternalStore", () => {
  it("returns the same object reference across repeated calls and updates when source changes", async () => {
    const a1 = readPrefs();
    expect(readPrefs()).toBe(a1);
    const work = await createProfile("Work");
    expect(setAppearanceFollow(work.id, "default")).toBe(true);
    switchLocalProfile(work.id);
    const linked1 = readPrefs();
    expect(readPrefs()).toBe(linked1);
    expect(linked1.appearanceSourceId).toBe("default");

    switchLocalProfile("default");
    writePrefs({ ...readPrefs(), theme: "dark" });
    switchLocalProfile(work.id);
    const linked2 = readPrefs();
    expect(linked2).not.toBe(linked1);
    expect(linked2.theme).toBe("dark");
    expect(readPrefs()).toBe(linked2);
  });
});
