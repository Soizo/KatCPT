import { describe, expect, it } from "vitest";
import { DEFAULT_PREFS } from "./defaults";
import type { Profile } from "./user-data-schema";
import {
  detachFollowersOf,
  isValidFollowTarget,
  prefsForYaml,
  resolveProfilePrefs,
  sanitizeAppearanceLinks,
  storedPrefsForWrite,
  wouldFollowCycle,
} from "./profile-appearance";

const profile = (
  id: string,
  overrides: Partial<Profile["prefs"]> = {},
): Profile => ({
  id,
  name: id,
  prefs: { ...structuredClone(DEFAULT_PREFS), ...overrides },
  agents: [{ id: `a-${id}`, name: "Kat" }],
  activeAgentId: `a-${id}`,
  providers: [],
});

describe("profile appearance follow", () => {
  it("resolves theme/fonts/language/shortcuts by reference without storing copies", () => {
    const source = profile("work", {
      theme: "dark",
      fonts: { ...DEFAULT_PREFS.fonts, mono: '"Custom Mono", monospace' },
      shortcuts: { ...DEFAULT_PREFS.shortcuts, newSession: ["meta+shift+n"] },
    });
    const follower = profile("home", {
      theme: "light",
      autoCompact: false,
      appearanceSourceId: "work",
    });
    const profiles = [source, follower];

    const resolved = resolveProfilePrefs(follower, profiles);
    expect(resolved.theme).toBe("dark");
    expect(resolved.fonts.mono).toBe('"Custom Mono", monospace');
    expect(resolved.shortcuts.newSession).toEqual(["meta+shift+n"]);
    expect(resolved.appearanceSourceId).toBe("work");
    expect(resolved.autoCompact).toBe(false);

    // YAML omits the four appearance fields and stores only the reference.
    const yamlPrefs = prefsForYaml(
      storedPrefsForWrite(
        follower,
        {
          ...resolved,
          autoCompact: true,
        },
        profiles,
      ),
    );
    expect(yamlPrefs).not.toHaveProperty("theme");
    expect(yamlPrefs).not.toHaveProperty("fonts");
    expect(yamlPrefs).not.toHaveProperty("language");
    expect(yamlPrefs).not.toHaveProperty("shortcuts");
    expect(yamlPrefs.appearanceSourceId).toBe("work");
    expect(yamlPrefs.autoCompact).toBe(true);

    // While linked, a non-appearance writePrefs never overwrites local stored
    // appearance fallbacks with source's resolved values.
    const stored = storedPrefsForWrite(follower, resolved, profiles);
    expect(stored.theme).toBe("light");
  });

  it("supports chains but rejects self-links and cycles", () => {
    const a = profile("a");
    const b = profile("b", { appearanceSourceId: "a", theme: "dark" });
    const c = profile("c", { appearanceSourceId: "b" });
    const profiles = [a, b, c];

    expect(wouldFollowCycle(profiles, "a", "c")).toBe(true);
    expect(isValidFollowTarget(profiles, "a", "a")).toBe(false);
    expect(isValidFollowTarget(profiles, "c", "a")).toBe(true);

    // Chained resolution follows b -> a for appearance values.
    a.prefs.theme = "dark";
    a.prefs.language = "en";
    expect(
      resolveProfilePrefs(c, [profile("a", { theme: "dark" }), b, c]).theme,
    ).toBe("dark");

    // Hand-edited cyclic YAML is sanitized deterministically.
    const x = profile("x", { appearanceSourceId: "y" });
    const y = profile("y", { appearanceSourceId: "x" });
    const clean = sanitizeAppearanceLinks([x, y]);
    for (const p of clean) {
      if (p.prefs.appearanceSourceId)
        expect(wouldFollowCycle(clean, p.id, p.prefs.appearanceSourceId)).toBe(
          false,
        );
    }

    // Dangling reference cleared by sanitize.
    const orphan = profile("orphan", { appearanceSourceId: "missing" });
    expect(
      sanitizeAppearanceLinks([orphan])[0]?.prefs.appearanceSourceId,
    ).toBeUndefined();
  });

  it("unlinking copies current resolved values and source deletion detaches followers", () => {
    const source = profile("src", { theme: "dark", language: "en" });
    const follower = profile("sub", {
      theme: "light",
      appearanceSourceId: "src",
    });
    const profiles = [source, follower];

    const unlinked = storedPrefsForWrite(
      follower,
      {
        ...follower.prefs,
        appearanceSourceId: undefined,
        theme: "light",
      },
      profiles,
    );
    // Simulate unlink via resolved values (what setAppearanceFollow does).
    const resolved = resolveProfilePrefs(follower, profiles);
    expect(resolved.theme).toBe("dark");
    expect(unlinked.theme).toBe("light");

    const remaining = detachFollowersOf(profiles, "src").filter(
      (p) => p.id !== "src",
    );
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.prefs.appearanceSourceId).toBeUndefined();
    expect(remaining[0]?.prefs.theme).toBe("dark");
    // And YAML now stores concrete values again.
    expect(prefsForYaml(remaining[0]!.prefs)).toHaveProperty("theme", "dark");
  });
});
