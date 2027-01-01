/** Independent Profiles end-to-end against a profile-aware disk mock: isolated
 * folders/sessions/keys per Profile, per-webview Profile binding, Trash key
 * retention and Restore fidelity, key-first delete ordering on failure,
 * appearance follow and cross-webview CAS write-set merge. */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { parse, stringify as stringifyYaml } from "yaml";
import {
  applyAndPersist,
  copyAgentToProfile,
  createProfile,
  currentProfileId,
  deleteProfile,
  deleteTrashedProfileForever,
  getProviderKey,
  initUserData,
  listProfiles,
  moveAgentToProfile,
  profileForSession,
  profileKeysToDelete,
  providerKeyRef,
  providerKeyRefFor,
  readPrefs,
  readProfileSessions,
  readProfileTrash,
  readSessionMessages,
  readUserData,
  renameProfile,
  restoreProfileFromTrash,
  searchKeyRefFor,
  setProfileAvatar,
  setAppearanceFollow,
  setDefaultProfileId,
  setLocalProfileId,
  setProviderKey,
  switchLocalProfile,
  ttsKeyRefFor,
  writeAgents,
  writePrefs,
  writeProviders,
  writeSessionMessages,
  writeSessionMeta,
  type Profile,
} from "./user-data";
import {
  buildCredentialGiftPlan,
  executeCredentialGift,
  GiftNeedsConfirmationError,
  inspectCredentialGift,
} from "./credential-gift";
import { publishActivity } from "./session-activity";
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
let beforeAgentMove: (() => void) | null;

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
    case "move_agent_to_profile": {
      if (beforeAgentMove) {
        const hook = beforeAgentMove;
        beforeAgentMove = null;
        hook();
      }
      const expected = (a.expectedYaml as string | null) ?? null;
      if (yamlDoc !== expected) return false;
      const fromPrefix = `${liveRoot(a.fromProfile as string)}/${a.agent as string}/`;
      const toPrefix = `${liveRoot(a.toProfile as string)}/${a.agent as string}/`;
      if (hasPrefix(agentDisk, toPrefix) || hasPrefix(sessionDisk, toPrefix))
        throw new Error(
          `agent folder destination already exists: ${a.agent as string}`,
        );
      rekeyPrefix(agentDisk, fromPrefix, toPrefix);
      rekeyPrefix(sessionDisk, fromPrefix, toPrefix);
      yamlDoc = a.contents as string;
      return true;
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
      // Tauri v2 commands take camelCase JS arg keys (`to_trash` -> `toTrash`);
      // reject anything else like the real deserializer does.
      if (typeof a.toTrash !== "boolean")
        throw new Error(
          "invalid args `toTrash` for command `move_profile_folder`",
        );
      const toTrash = a.toTrash;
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
    case "copy_secret": {
      const value = keychain.get(a.fromReference as string);
      if (value === undefined) return false;
      keychain.set(a.toReference as string, value);
      return true;
    }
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
  beforeAgentMove = null;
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

describe("agent move and copy across Profiles", () => {
  it("moves an agent folder, sessions, transcripts and workspaces into another Profile", async () => {
    await applyAndPersist({
      ...readUserData(),
      profiles: readUserData().profiles.map((p) =>
        p.id === "default"
          ? {
              ...p,
              agents: [
                p.agents[0],
                {
                  id: "coder",
                  name: "Coder",
                  systemPrompt: "You are coder",
                  systemPromptExtra: "Extra",
                  tools: { ...DEFAULT_AGENT_TOOLS },
                  activeSessionId: "s-move",
                },
              ],
              activeAgentId: "coder",
            }
          : p,
      ),
    });
    await writeSessionMeta({
      id: "s-move",
      agentId: "coder",
      title: "Movable",
      createdAt: 10,
    });
    await writeSessionMessages("s-move", {
      headId: "m1",
      messages: [
        {
          parentId: null,
          message: {
            id: "m1",
            role: "user",
            content: [{ type: "text", text: "hi" }],
          },
        },
      ],
    });
    sessionDisk.set(
      `${liveRoot("default")}/coder/s-move/workspace/out.txt`,
      "artifact",
    );
    const work = await createProfile("Work");
    const workKat = findProfile(work.id).activeAgentId;

    // Run from a window bound to Work so source lookup is explicit, not local.
    switchLocalProfile(work.id);
    await writeSessionMeta({
      id: "s-work",
      agentId: workKat,
      title: "Work existing",
      createdAt: 20,
    });
    await moveAgentToProfile("default", work.id, "coder");

    const def = findProfile("default");
    const target = findProfile(work.id);
    expect(def.agents.map((a) => a.id)).toEqual(["kat"]);
    expect(def.activeAgentId).toBe("kat");
    expect(target.agents.map((a) => a.id)).toContain("coder");
    expect(target.activeAgentId).toBe(workKat);
    expect(target.agents.find((a) => a.id === "coder")?.systemPrompt).toBe(
      "You are coder",
    );
    expect(profileForSession("s-move")).toBe(work.id);
    expect(profileForSession("s-work")).toBe(work.id);
    expect(readProfileSessions("default", "coder")).toEqual([]);
    expect(readProfileSessions(work.id, "coder").map((s) => s.id)).toEqual([
      "s-move",
    ]);
    const messages = await readSessionMessages("s-move");
    expect(messages?.messages).toHaveLength(1);
    expect(
      sessionDisk.get(`${liveRoot(work.id)}/coder/s-move/workspace/out.txt`),
    ).toBe("artifact");
    expect(
      [...sessionDisk.keys()].some((k) =>
        k.startsWith(`${liveRoot("default")}/coder/`),
      ),
    ).toBe(false);
  });

  it("refuses last agent, target id/folder collision, self move and running sessions", async () => {
    const work = await createProfile("Work");
    await applyAndPersist({
      ...readUserData(),
      profiles: readUserData().profiles.map((p) =>
        p.id === "default"
          ? {
              ...p,
              agents: [
                ...p.agents,
                {
                  id: "coder",
                  name: "Coder",
                  tools: { ...DEFAULT_AGENT_TOOLS },
                },
              ],
            }
          : p,
      ),
    });
    await expect(
      moveAgentToProfile(
        work.id,
        "default",
        findProfile(work.id).activeAgentId,
      ),
    ).rejects.toThrow(/at least one agent/);
    await expect(
      moveAgentToProfile("default", "default", "kat"),
    ).rejects.toThrow();

    // Target already lists agent id "kat" even though folder names differ.
    await applyAndPersist({
      ...readUserData(),
      profiles: readUserData().profiles.map((p) =>
        p.id === work.id
          ? {
              ...p,
              agents: [
                ...p.agents,
                {
                  id: "kat",
                  name: "Shadow",
                  tools: { ...DEFAULT_AGENT_TOOLS },
                },
              ],
            }
          : p,
      ),
    });
    await expect(moveAgentToProfile("default", work.id, "kat")).rejects.toThrow(
      /already has an agent with this ID/,
    );
    expect(findProfile("default").agents.map((a) => a.id)).toEqual([
      "kat",
      "coder",
    ]);

    // Clean up colliding YAML entry and files; an unreferenced target folder
    // on disk still blocks the move.
    await applyAndPersist({
      ...readUserData(),
      profiles: readUserData().profiles.map((p) =>
        p.id === work.id
          ? { ...p, agents: p.agents.filter((a) => a.id !== "kat") }
          : p,
      ),
    });
    for (const k of [...agentDisk.keys()])
      if (k.startsWith(`${liveRoot(work.id)}/kat/`)) agentDisk.delete(k);
    sessionDisk.set(
      `${liveRoot(work.id)}/kat/s-orphan/session.json`,
      JSON.stringify({
        id: "s-orphan",
        agentId: "kat",
        title: "",
        createdAt: 1,
      }),
    );
    await expect(moveAgentToProfile("default", work.id, "kat")).rejects.toThrow(
      /destination already exists/,
    );
    expect(findProfile("default").agents.map((a) => a.id)).toEqual([
      "kat",
      "coder",
    ]);
    for (const k of [...sessionDisk.keys()])
      if (k.startsWith(`${liveRoot(work.id)}/kat/`)) sessionDisk.delete(k);

    // Running session activity blocks moving.
    await writeSessionMeta({
      id: "s-busy",
      agentId: "kat",
      title: "Busy",
      createdAt: 1,
    });
    publishActivity("s-busy", true, false);
    await expect(moveAgentToProfile("default", work.id, "kat")).rejects.toThrow(
      /running sessions/,
    );
    publishActivity("s-busy", false, false);
    expect(findProfile("default").agents.map((a) => a.id)).toEqual([
      "kat",
      "coder",
    ]);
  });

  it("retries move after a concurrent YAML write changed disk first", async () => {
    const work = await createProfile("Work");
    await applyAndPersist({
      ...readUserData(),
      profiles: readUserData().profiles.map((p) =>
        p.id === "default"
          ? {
              ...p,
              agents: [
                ...p.agents,
                {
                  id: "coder",
                  name: "Coder",
                  tools: { ...DEFAULT_AGENT_TOOLS },
                },
              ],
            }
          : p,
      ),
    });
    await writeSessionMeta({
      id: "s-cas",
      agentId: "coder",
      title: "CAS move",
      createdAt: 1,
    });
    beforeAgentMove = () => {
      const doc = parse(yamlDoc!) as Record<string, unknown>;
      const profiles = doc.profiles as { id: string; name: string }[];
      profiles.find((p) => p.id === work.id)!.name = "Externally renamed";
      yamlDoc = stringifyYaml(doc);
    };
    await moveAgentToProfile("default", work.id, "coder");
    expect(findProfile(work.id).name).toBe("Externally renamed");
    expect(findProfile(work.id).agents.map((a) => a.id)).toContain("coder");
    expect(findProfile("default").agents.map((a) => a.id)).toEqual(["kat"]);
  });

  it("copies config only with a fresh id and no sessions or activeSessionId", async () => {
    const sourceAgent = {
      id: "helper",
      name: "Helper",
      systemPrompt: "Persona",
      systemPromptExtra: "Extra",
      reminder: "<system-reminder>r</system-reminder>",
      variables: "export default 1",
      defaultModel: { value: "openai/gpt-1", effort: "high" },
      lastModel: { value: "openai/gpt-1" },
      tools: { ...DEFAULT_AGENT_TOOLS },
      activeSessionId: "s-helper",
    } as Profile["agents"][number];
    await applyAndPersist({
      ...readUserData(),
      profiles: readUserData().profiles.map((p) =>
        p.id === "default" ? { ...p, agents: [...p.agents, sourceAgent] } : p,
      ),
    });
    await writeSessionMeta({
      id: "s-helper",
      agentId: "helper",
      title: "Source chat",
      createdAt: 1,
    });
    await writeSessionMessages("s-helper", {
      headId: "h1",
      messages: [
        {
          parentId: null,
          message: {
            id: "h1",
            role: "user",
            content: [{ type: "text", text: "secret" }],
          },
        },
      ],
    });
    sessionDisk.set(
      `${liveRoot("default")}/helper/s-helper/workspace/a.txt`,
      "ws",
    );
    const work = await createProfile("Work");
    const workActive = findProfile(work.id).activeAgentId;

    const localCopy = await copyAgentToProfile("default", "helper", "default");
    expect(localCopy.id).not.toBe("helper");
    expect(localCopy.name).toBe("Helper (copy)");
    expect(localCopy.activeSessionId).toBeUndefined();
    expect(localCopy.systemPrompt).toBe("Persona");
    expect(localCopy.systemPromptExtra).toBe("Extra");
    expect(localCopy.reminder).toBe("<system-reminder>r</system-reminder>");
    expect(localCopy.variables).toBe("export default 1");
    expect(localCopy.defaultModel).toEqual({
      value: "openai/gpt-1",
      effort: "high",
    });
    expect(readProfileSessions("default", localCopy.id)).toEqual([]);
    expect(
      [...sessionDisk.keys()].filter(
        (k) => k.includes(`/helper-copy`) || k.includes(`/${localCopy.id}/`),
      ),
    ).toEqual([]);
    expect(
      agentDisk.get(`${liveRoot("default")}/${localCopy.id}/system.txt`),
    ).toBe("Persona");

    const crossCopy = await copyAgentToProfile("default", "helper", work.id);
    expect(crossCopy.id).not.toBe(localCopy.id);
    expect(crossCopy.name).toBe("Helper");
    expect(crossCopy.activeSessionId).toBeUndefined();
    expect(findProfile(work.id).activeAgentId).toBe(workActive);
    expect(readProfileSessions(work.id, crossCopy.id)).toEqual([]);
    // Original untouched, including its session and activeSessionId.
    const original = findProfile("default").agents.find(
      (a) => a.id === "helper",
    )!;
    expect(original.activeSessionId).toBe("s-helper");
    expect(readProfileSessions("default", "helper").map((s) => s.id)).toEqual([
      "s-helper",
    ]);
  });
});

describe("default Profile selection", () => {
  it("sets the cold-start default without switching open window bindings", async () => {
    const work = await createProfile("Work");
    switchLocalProfile("default");
    expect(currentProfileId()).toBe("default");

    expect(await setDefaultProfileId(work.id)).toBe(true);
    expect(readUserData().activeProfileId).toBe(work.id);
    expect(currentProfileId()).toBe("default");
    expect(yamlDoc).toContain(`activeProfileId: ${work.id}`);

    // A cold-start window with no local binding opens on the new default.
    setLocalProfileId(null);
    await initUserData();
    expect(currentProfileId()).toBe(work.id);
  });
});

describe("profile avatar", () => {
  it("persists, normalizes and clears Profile avatar through YAML and Trash", async () => {
    const work = await createProfile("Work");
    expect(work.avatar).toBeUndefined();

    await setProfileAvatar(work.id, "twemoji:1f408");
    expect(findProfile(work.id).avatar).toBe("twemoji:1f408");
    expect(yamlDoc).toContain("avatar: twemoji:1f408");

    // A cold read from persisted YAML keeps the avatar.
    await initUserData();
    expect(findProfile(work.id).avatar).toBe("twemoji:1f408");

    // Non-avatar strings normalize away instead of landing in YAML.
    await setProfileAvatar(work.id, "javascript:alert(1)");
    expect(findProfile(work.id).avatar).toBeUndefined();
    expect(yamlDoc).not.toContain("javascript:alert(1)");

    await setProfileAvatar(work.id, "https://example.com/p.png");
    await renameProfile(work.id, "Renamed Work");
    expect(findProfile(work.id).name).toBe("Renamed Work");
    expect(findProfile(work.id).avatar).toBe("https://example.com/p.png");

    await deleteProfile(work.id, { deleteKeys: false });
    expect(
      readProfileTrash().find((e) => e.profile.id === work.id)?.profile.avatar,
    ).toBe("https://example.com/p.png");

    await setProfileAvatar("default", "https://example.com/def.png");
    await setProfileAvatar("default", undefined);
    expect(findProfile("default").avatar).toBeUndefined();
    expect(yamlDoc).not.toContain("https://example.com/def.png");
  });
});

describe("credential gift between Profiles", () => {
  const setProfileProviders = async (
    profileId: string,
    providers: Profile["providers"],
  ) => {
    await applyAndPersist({
      ...readUserData(),
      profiles: readUserData().profiles.map((p) =>
        p.id === profileId ? { ...p, providers } : p,
      ),
    });
  };

  it("gifts a model API key into target's own keyRef and keeps source key", async () => {
    await setProfileProviders("default", [
      {
        id: "openai",
        name: "OpenAI",
        format: "openai",
        enabled: true,
        keyRef: providerKeyRefFor("default", "openai"),
        models: [{ id: "gpt-gift", enabled: true }],
      },
    ]);
    await setProviderKey(providerKeyRefFor("default", "openai"), "sk-source");
    const work = await createProfile("Work");
    const spec = {
      kind: "provider" as const,
      sourceProfileId: "default",
      targetProfileId: work.id,
      providerId: "openai",
    };

    const plan = await inspectCredentialGift(spec);
    expect(plan.confirmReasons).toEqual([]);
    await executeCredentialGift(spec, { confirmOverwrite: false });

    const targetRef = providerKeyRefFor(work.id, "openai");
    expect(keychain.get("provider-default-openai")).toBe("sk-source");
    expect(keychain.get(targetRef)).toBe("sk-source");
    const targetProvider = findProfile(work.id).providers.find(
      (p) => p.id === "openai",
    )!;
    expect(targetProvider.keyRef).toBe(targetRef);
    expect(targetProvider.models).toEqual([{ id: "gpt-gift", enabled: true }]);

    // Deleting the source Profile's own keys never touches the target's gift.
    const deleteSourceKeys = profileKeysToDelete(findProfile("default"), [
      findProfile(work.id),
    ]);
    expect(deleteSourceKeys).not.toContain(targetRef);

    // Existing target key requires confirmation and is preserved without it.
    await setProviderKey(targetRef, "sk-target-old");
    await expect(
      executeCredentialGift(spec, { confirmOverwrite: false }),
    ).rejects.toBeInstanceOf(GiftNeedsConfirmationError);
    expect(keychain.get(targetRef)).toBe("sk-target-old");
    await executeCredentialGift(spec, { confirmOverwrite: true });
    expect(keychain.get(targetRef)).toBe("sk-source");
    expect(keychain.get("provider-default-openai")).toBe("sk-source");
  });

  it("refuses provider gift to a different Base URL and normalizes trailing slashes", () => {
    const data = readUserData();
    const workId = "work-endpoint";
    const withTwo: typeof data = {
      ...data,
      profiles: [
        {
          ...data.profiles[0],
          providers: [
            {
              id: "custom-1",
              name: "Custom",
              format: "openai-compatible",
              baseUrl: "https://a.example.test/v1/",
              enabled: true,
              keyRef: "provider-default-custom-1",
              models: [{ id: "m", enabled: true }],
            },
          ],
        },
        {
          ...data.profiles[0],
          id: workId,
          name: "Other",
          activeAgentId: "other-kat",
          agents: [
            { id: "other-kat", name: "Kat", tools: { ...DEFAULT_AGENT_TOOLS } },
          ],
          providers: [
            {
              id: "custom-1",
              name: "Other Custom",
              format: "openai-compatible",
              baseUrl: "https://b.example.test/v1",
              enabled: true,
              keyRef: "provider-other-custom-1",
              models: [{ id: "m", enabled: true }],
            },
          ],
        },
      ],
      activeProfileId: "default",
    };
    const spec = {
      kind: "provider" as const,
      sourceProfileId: "default",
      targetProfileId: workId,
      providerId: "custom-1",
    };
    expect(() => buildCredentialGiftPlan(withTwo, spec, false)).toThrow(
      /different Base URL or format/,
    );
    // Same origin/version path modulo trailing slash is compatible and keeps target config.
    const normalized: typeof data = structuredClone(withTwo);
    normalized.profiles[1].providers[0].baseUrl = "https://a.example.test/v1";
    const plan = buildCredentialGiftPlan(normalized, spec, false);
    expect(
      plan.nextData.profiles.find((p) => p.id === workId)!.providers[0].name,
    ).toBe("Other Custom");
    expect(
      plan.nextData.profiles.find((p) => p.id === workId)!.providers[0].baseUrl,
    ).toBe("https://a.example.test/v1");
    expect(plan.targetRef).toBe(`provider-${workId}-custom-1`);
  });

  it("gifts search source keys by appending without reordering and blocks URL mismatch", async () => {
    await applyAndPersist({
      ...readUserData(),
      profiles: readUserData().profiles.map((p) =>
        p.id === "default"
          ? {
              ...p,
              prefs: {
                ...p.prefs,
                search: {
                  sources: [
                    {
                      id: "firecrawl",
                      kind: "firecrawl",
                      enabled: true,
                      keyRef: searchKeyRefFor("default", "firecrawl"),
                    },
                    {
                      id: "http",
                      kind: "http",
                      enabled: true,
                      url: "https://search-a.example.test",
                      keyRef: searchKeyRefFor("default", "http"),
                    },
                    {
                      id: "searxng",
                      kind: "searxng",
                      enabled: true,
                      url: "https://searx.example.test",
                    },
                  ],
                },
              },
            }
          : p,
      ),
    });
    const work = await createProfile("Work");
    await applyAndPersist({
      ...readUserData(),
      profiles: readUserData().profiles.map((p) =>
        p.id === work.id
          ? {
              ...p,
              prefs: {
                ...p.prefs,
                search: {
                  sources: [
                    { id: "tavily", kind: "tavily", enabled: true },
                    {
                      id: "http",
                      kind: "http",
                      enabled: true,
                      url: "https://search-b.example.test",
                    },
                  ],
                },
              },
            }
          : p,
      ),
    });
    await setProviderKey(searchKeyRefFor("default", "firecrawl"), "fc-secret");
    await setProviderKey(searchKeyRefFor("default", "http"), "http-secret");

    await executeCredentialGift(
      {
        kind: "search",
        sourceProfileId: "default",
        targetProfileId: work.id,
        sourceId: "firecrawl",
      },
      { confirmOverwrite: false },
    );
    const sources = findProfile(work.id).prefs.search.sources;
    expect(sources.map((s) => s.id)).toEqual(["tavily", "http", "firecrawl"]);
    expect(sources[2].keyRef).toBe(searchKeyRefFor(work.id, "firecrawl"));
    expect(keychain.get(searchKeyRefFor(work.id, "firecrawl"))).toBe(
      "fc-secret",
    );
    expect(keychain.get(searchKeyRefFor("default", "firecrawl"))).toBe(
      "fc-secret",
    );

    await expect(
      inspectCredentialGift({
        kind: "search",
        sourceProfileId: "default",
        targetProfileId: work.id,
        sourceId: "http",
      }),
    ).rejects.toThrow(/different search source with this ID/);
    expect(keychain.get(searchKeyRefFor(work.id, "http")) ?? null).toBeNull();
    await expect(
      inspectCredentialGift({
        kind: "search",
        sourceProfileId: "default",
        targetProfileId: work.id,
        sourceId: "searxng",
      }),
    ).rejects.toThrow(/does not take an API key/);
  });

  it("gifts TTS and GitHub credentials to canonical target refs", async () => {
    const work = await createProfile("Work");
    await applyAndPersist({
      ...readUserData(),
      profiles: readUserData().profiles.map((p) => {
        if (p.id === "default")
          return {
            ...p,
            prefs: {
              ...p.prefs,
              services: {
                ...p.prefs.services,
                tts: {
                  ...p.prefs.services.tts,
                  baseUrl: "https://speech-a.example.test/v1/",
                  model: "model-a",
                  keyRef: ttsKeyRefFor("default"),
                },
              },
            },
          };
        if (p.id === work.id)
          return {
            ...p,
            prefs: {
              ...p.prefs,
              services: {
                ...p.prefs.services,
                tts: {
                  ...p.prefs.services.tts,
                  enabled: false,
                  baseUrl: "https://speech-b.example.test/v1",
                  model: "model-b",
                  voice: "nova",
                  keyRef: ttsKeyRefFor(work.id),
                },
              },
            },
          };
        return p;
      }),
    });
    await setProviderKey(ttsKeyRefFor("default"), "tts-secret");
    await setProviderKey(ttsKeyRefFor(work.id), "tts-old-target");
    await setProviderKey(`connect-default-github`, "gh-source-token");

    const ttsSpec = {
      kind: "tts" as const,
      sourceProfileId: "default",
      targetProfileId: work.id,
    };
    const ttsPlan = await inspectCredentialGift(ttsSpec);
    expect(ttsPlan.confirmReasons).toEqual(["targetKey", "ttsEndpoint"]);
    await expect(
      executeCredentialGift(ttsSpec, { confirmOverwrite: false }),
    ).rejects.toBeInstanceOf(GiftNeedsConfirmationError);
    expect(keychain.get(ttsKeyRefFor(work.id))).toBe("tts-old-target");

    await executeCredentialGift(ttsSpec, { confirmOverwrite: true });
    const ttsAfter = findProfile(work.id).prefs.services.tts;
    expect(ttsAfter.keyRef).toBe(ttsKeyRefFor(work.id));
    expect(ttsAfter.baseUrl).toBe("https://speech-a.example.test/v1/");
    expect(ttsAfter.model).toBe("model-a");
    expect(ttsAfter.voice).toBe("nova");
    expect(ttsAfter.enabled).toBe(false);
    expect(keychain.get(ttsKeyRefFor(work.id))).toBe("tts-secret");
    expect(keychain.get(ttsKeyRefFor("default"))).toBe("tts-secret");

    const ghSpec = {
      kind: "github" as const,
      sourceProfileId: "default",
      targetProfileId: work.id,
    };
    const ghPlan = await inspectCredentialGift(ghSpec);
    expect(ghPlan.confirmReasons).toEqual([]);
    await executeCredentialGift(ghSpec, { confirmOverwrite: false });
    expect(keychain.get(`connect-${work.id}-github`)).toBe("gh-source-token");
    expect(keychain.get("connect-default-github")).toBe("gh-source-token");
    expect(findProfile(work.id).prefs.connect.github.enabled).toBe(true);

    // Mail gift appends a new account on target without touching other mailboxes.
    await applyAndPersist({
      ...readUserData(),
      profiles: readUserData().profiles.map((p) => {
        if (p.id === "default") {
          return {
            ...p,
            prefs: {
              ...p.prefs,
              connect: {
                ...p.prefs.connect,
                mail: {
                  accounts: [
                    {
                      id: "default",
                      enabled: true,
                      backend: "imap" as const,
                      server: "imaps://imap.example.test:993",
                      username: "alice@example.test",
                    },
                  ],
                },
              },
            },
          };
        }
        if (p.id === work.id) {
          return {
            ...p,
            prefs: {
              ...p.prefs,
              connect: {
                ...p.prefs.connect,
                mail: {
                  accounts: [
                    {
                      id: "default",
                      enabled: true,
                      backend: "imap" as const,
                      server: "imaps://imap.work.test:993",
                      username: "other@work.test",
                    },
                  ],
                },
              },
            },
          };
        }
        return p;
      }),
    });
    await setProviderKey(`connect-default-mail`, "mail-app-password");
    await setProviderKey(
      `connect-${work.id}-mail`,
      "target-existing-mail-password",
    );
    const mailSpec = {
      kind: "mail" as const,
      sourceProfileId: "default",
      accountId: "default",
      targetProfileId: work.id,
    };
    await executeCredentialGift(mailSpec, { confirmOverwrite: false });
    const targetMail = findProfile(work.id).prefs.connect.mail.accounts;
    expect(targetMail).toHaveLength(2);
    expect(targetMail[0].username).toBe("other@work.test");
    expect(keychain.get(`connect-${work.id}-mail`)).toBe(
      "target-existing-mail-password",
    );
    expect(targetMail[1]).toMatchObject({
      enabled: true,
      username: "alice@example.test",
      server: "imaps://imap.example.test:993",
      keyRef: targetMail[1].keyRef,
    });
    expect(targetMail[1].keyRef).not.toBe("connect-default-mail");
    expect(keychain.get(targetMail[1].keyRef!)).toBe("mail-app-password");
    expect(keychain.get("connect-default-mail")).toBe("mail-app-password");
    expect(
      profileKeysToDelete(findProfile("default"), [findProfile(work.id)]),
    ).not.toContain(targetMail[1].keyRef);

    // Re-gifting the same mailbox updates the matched account only after
    // confirmation, never duplicating it or overwriting another account.
    expect(await inspectCredentialGift(mailSpec)).toMatchObject({
      confirmReasons: ["targetKey"],
    });
    await expect(
      executeCredentialGift(mailSpec, { confirmOverwrite: false }),
    ).rejects.toBeInstanceOf(GiftNeedsConfirmationError);
    await setProviderKey(`connect-default-mail`, "mail-password-v2");
    await executeCredentialGift(mailSpec, { confirmOverwrite: true });
    expect(findProfile(work.id).prefs.connect.mail.accounts).toHaveLength(2);
    expect(keychain.get(targetMail[1].keyRef!)).toBe("mail-password-v2");

    // Gmail gift: source "default" (alice) and target "default" (bob) share the
    // account id but hold different mailboxes — gift must never clobber bob.
    await setProviderKey(
      `connect-default-gmail`,
      '{"clientId":"c","refreshToken":"r1"}',
    );
    await setProviderKey(
      `connect-${work.id}-gmail`,
      '{"clientId":"c","refreshToken":"bob-refresh"}',
    );
    await applyAndPersist({
      ...readUserData(),
      profiles: readUserData().profiles.map((p) =>
        p.id === "default"
          ? {
              ...p,
              prefs: {
                ...p.prefs,
                connect: {
                  ...p.prefs.connect,
                  gmail: {
                    accounts: [
                      {
                        id: "default",
                        enabled: true,
                        email: "alice@gmail.test",
                        name: "Personal",
                      },
                    ],
                  },
                },
              },
            }
          : p.id === work.id
            ? {
                ...p,
                prefs: {
                  ...p.prefs,
                  connect: {
                    ...p.prefs.connect,
                    gmail: {
                      accounts: [
                        {
                          id: "default",
                          enabled: true,
                          email: "bob@gmail.test",
                        },
                      ],
                    },
                  },
                },
              }
            : p,
      ),
    });
    const gmailSpec = {
      kind: "gmail" as const,
      sourceProfileId: "default",
      accountId: "default",
      targetProfileId: work.id,
    };
    await executeCredentialGift(gmailSpec, { confirmOverwrite: false });
    const targetGmail = findProfile(work.id).prefs.connect.gmail.accounts;
    expect(targetGmail).toHaveLength(2);
    expect(targetGmail[0]).toMatchObject({
      id: "default",
      email: "bob@gmail.test",
      enabled: true,
    });
    expect(targetGmail[1]).toMatchObject({
      email: "alice@gmail.test",
      name: "Personal",
      enabled: true,
    });
    expect(targetGmail[1].keyRef).toBe(
      `connect-${work.id}-gmail-${targetGmail[1].id}`,
    );
    expect(keychain.get(targetGmail[1].keyRef!)).toBe(
      keychain.get("connect-default-gmail"),
    );
    expect(keychain.get(`connect-${work.id}-gmail`)).toBe(
      '{"clientId":"c","refreshToken":"bob-refresh"}',
    );
    expect(keychain.get("connect-default-gmail")).toBe(
      '{"clientId":"c","refreshToken":"r1"}',
    );
  });
});
