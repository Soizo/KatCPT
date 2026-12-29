import { describe, expect, it } from "vitest";
import {
  normalize,
  type Agent,
  type Provider,
  type UserData,
} from "./user-data-schema";
import { mergeUserDataThreeWay } from "./user-data-merge";

const doc = (overrides: Partial<UserData> = {}): UserData =>
  normalize({
    profiles: [
      {
        id: "p1",
        name: "Default",
        prefs: { theme: "system" } as never,
        agents: [{ id: "kat", name: "Kat" }],
        activeAgentId: "kat",
        providers: [],
        ...(overrides.profiles?.[0] ?? {}),
      },
    ],
    activeProfileId: "p1",
  });

const agent = (
  id: string,
  name: string,
  extra: Partial<Agent> = {},
): Agent => ({
  id,
  name,
  ...extra,
});

const provider = (id: string, models: string[], name = id): Provider => ({
  id,
  name,
  format: "openai-compatible",
  baseUrl: `https://${id}.example.test/v1`,
  enabled: true,
  models: models.map((m) => ({ id: m, enabled: true })),
});

describe("mergeUserDataThreeWay", () => {
  it("merges disjoint profile edits and disjoint agent additions", () => {
    const base = doc();
    const local = doc({
      profiles: [
        {
          ...base.profiles[0]!,
          name: "Renamed locally",
          agents: [...base.profiles[0]!.agents, agent("local-agent", "Local")],
        },
      ],
    });
    const disk = doc({
      profiles: [
        {
          ...base.profiles[0]!,
          prefs: { ...base.profiles[0]!.prefs, theme: "dark" },
          agents: [...base.profiles[0]!.agents, agent("disk-agent", "Disk")],
        },
      ],
    });

    const merged = mergeUserDataThreeWay(base, local, disk);
    const p = merged.profiles[0]!;
    expect(p.name).toBe("Renamed locally");
    expect(p.prefs.theme).toBe("dark");
    expect(p.agents.map((a) => a.id).sort()).toEqual([
      "disk-agent",
      "kat",
      "local-agent",
    ]);
  });

  it("honors clean deletes, keeps items edited on the other side and never clobbers another profile", () => {
    const a1 = agent("a1", "One");
    const a2 = agent("a2", "Two");
    const base = doc({
      profiles: [
        {
          id: "p1",
          name: "Default",
          prefs: {} as never,
          agents: [a1, a2],
          activeAgentId: "a1",
          providers: [],
        },
        {
          id: "p2",
          name: "Work",
          prefs: {} as never,
          agents: [agent("w1", "W1")],
          activeAgentId: "w1",
          providers: [],
        },
      ],
      activeProfileId: "p1",
    });

    // Local deletes a2 (untouched on disk); disk deletes a1 after editing it?
    // Make local delete a1 while disk edits a1's name -> disk edit survives.
    // Disk cleanly deletes a2 while local leaves a2 unchanged -> deletion applies.
    const local = doc({
      profiles: [{ ...base.profiles[0]!, agents: [a2] }, base.profiles[1]!],
    });
    const disk = doc({
      profiles: [
        { ...base.profiles[0]!, agents: [agent("a1", "One renamed on disk")] },
        base.profiles[1]!,
      ],
    });

    const merged = mergeUserDataThreeWay(base, local, disk);
    expect(merged.profiles[0]!.agents.map((a) => a.id)).toEqual(["a1"]);
    expect(merged.profiles[0]!.agents[0]?.name).toBe("One renamed on disk");
    expect(merged.profiles[1]).toEqual(base.profiles[1]);
  });

  it("merges provider model lists per model id instead of losing concurrent model additions", () => {
    const base = doc({
      profiles: [
        { ...doc().profiles[0]!, providers: [provider("openai", ["gpt-a"])] },
      ],
    });
    const local = doc({
      profiles: [
        {
          ...base.profiles[0]!,
          providers: [provider("openai", ["gpt-a", "local-model"])],
        },
      ],
    });
    const disk = doc({
      profiles: [
        {
          ...base.profiles[0]!,
          providers: [provider("openai", ["gpt-a", "disk-model"])],
        },
      ],
    });

    const merged = mergeUserDataThreeWay(base, local, disk);
    expect(
      merged.profiles[0]!.providers[0]?.models.map((m) => m.id).sort(),
    ).toEqual(["disk-model", "gpt-a", "local-model"]);
  });

  it("takes local default activeProfileId only when local changed it", () => {
    const base = doc();
    const withSecond = normalize({
      profiles: [
        ...base.profiles,
        {
          ...base.profiles[0]!,
          id: "p2",
          name: "Two",
          agents: [agent("k2", "Kat")],
        },
      ],
      activeProfileId: "p1",
    });
    const local = { ...withSecond, activeProfileId: "p2" };
    const disk = { ...withSecond, activeProfileId: "p1" };
    expect(mergeUserDataThreeWay(withSecond, local, disk).activeProfileId).toBe(
      "p2",
    );
    expect(
      mergeUserDataThreeWay(withSecond, withSecond, disk).activeProfileId,
    ).toBe("p1");
  });
});
