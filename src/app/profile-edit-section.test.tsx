// @vitest-environment happy-dom

/** Profiles list + Profile Edit subpage: rename lives in the subpage (not inline
 *  on list rows), Edit opens it, avatars render only when set and reuse the
 *  shared AvatarEditor controls. */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Profile } from "./user-data-schema";
import "./i18n";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let profiles: Profile[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((cb) => cb());

const basePrefs = { theme: "system" } as unknown as Profile["prefs"];

const makeProfile = (id: string, name: string, avatar?: string): Profile => ({
  id,
  name,
  ...(avatar ? { avatar } : {}),
  prefs: basePrefs,
  agents: [{ id: `${id}-kat`, name: "Kat" }] as unknown as Profile["agents"],
  activeAgentId: `${id}-kat`,
  providers: [],
});

const renameProfileMock = vi.fn(
  async (id: string, name: string): Promise<void> => {
    profiles = profiles.map((p) => (p.id === id ? { ...p, name } : p));
    emit();
  },
);
const setProfileAvatarMock = vi.fn(
  async (id: string, avatar: string | undefined): Promise<void> => {
    profiles = profiles.map((p) => {
      if (p.id !== id) return p;
      const next = { ...p };
      if (avatar) next.avatar = avatar;
      else delete next.avatar;
      return next;
    });
    emit();
  },
);

const createProfileMock = vi.fn(async (name: string) => {
  const id = `p${profiles.length + 1}`;
  profiles = [...profiles, makeProfile(id, name)];
  emit();
});

const EMPTY_TRASH: unknown[] = [];

vi.mock("./user-data", () => ({
  subscribeUserData: (cb: () => void) => {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
  listProfiles: () => profiles,
  readUserData: () => ({ activeProfileId: "p1", profiles }),
  readProfileTrash: () => EMPTY_TRASH,
  readProfileSessions: () => [],
  ensureSessionIndex: async () => {},
  createProfile: (name: string) => createProfileMock(name),
  deleteProfile: async () => {},
  deleteTrashedProfileForever: async () => {},
  restoreProfileFromTrash: async () => {},
  setDefaultProfileId: async () => true,
  renameProfile: (id: string, name: string) => renameProfileMock(id, name),
  setProfileAvatar: (id: string, avatar: string | undefined) =>
    setProfileAvatarMock(id, avatar),
}));

import { ProfilesSection } from "./profiles-section";
import { ProfileEditSection } from "./profile-edit-section";

const mount = async (element: React.ReactElement) => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(element);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return {
    host,
    unmount: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
};

const fireClick = async (el: Element | null) => {
  expect(el).toBeTruthy();
  await act(async () => {
    el!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
};

describe("Profiles list and Profile Edit subpage", () => {
  beforeEach(() => {
    profiles = [
      makeProfile("p1", "Personal"),
      makeProfile("p2", "Work", "twemoji:1f408"),
    ];
    renameProfileMock.mockClear();
    setProfileAvatarMock.mockClear();
    createProfileMock.mockClear();
  });

  it("list rows hide missing avatars, drop inline rename and route Edit to the subpage", async () => {
    const onEdit = vi.fn();
    const { host, unmount } = await mount(<ProfilesSection onEdit={onEdit} />);
    try {
      const row1 = host.querySelector("[data-slot='aui_profile-row-p1']");
      const row2 = host.querySelector("[data-slot='aui_profile-row-p2']");
      expect(row1?.querySelector("img")).toBeNull();
      expect(row2?.querySelector("img")?.getAttribute("src")).toContain(
        "1f408.svg",
      );
      expect(
        host.querySelector("[data-slot='aui_profile-rename-p1']"),
      ).toBeNull();
      expect(
        host.querySelector("[data-slot='aui_profile-set-default-p2']"),
      ).not.toBeNull();

      await fireClick(host.querySelector("[data-slot='aui_profile-edit-p2']"));
      expect(onEdit).toHaveBeenCalledWith("p2");
      expect(host.querySelector("input[value='Work']")).toBeNull();
    } finally {
      await unmount();
    }
  });

  it("unified filter-add input filters on type, never adds on Enter, adds on button click and clears filter", async () => {
    const { host, unmount } = await mount(
      <ProfilesSection onEdit={() => {}} />,
    );
    try {
      const input = host.querySelector<HTMLInputElement>(
        "[data-slot='aui_profile-new-name']",
      )!;
      const addButton = host.querySelector<HTMLButtonElement>(
        "[data-slot='aui_profile-create']",
      )!;
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!;
      const type = async (text: string) => {
        await act(async () => {
          setter.call(input, text);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        });
      };

      await type("wor");
      expect(host.querySelector("[data-slot='aui_profile-row-p1']")).toBeNull();
      expect(
        host.querySelector("[data-slot='aui_profile-row-p2']"),
      ).not.toBeNull();
      expect(createProfileMock).not.toHaveBeenCalled();

      await act(async () => {
        input.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
        );
      });
      expect(createProfileMock).not.toHaveBeenCalled();

      await act(async () => {
        input.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
        );
      });
      expect(input.value).toBe("");
      expect(
        host.querySelector("[data-slot='aui_profile-row-p1']"),
      ).not.toBeNull();

      // Non-matching filter offers a clickable "Click to add" hint.
      await type("zzz-no-match");
      const hint = host.querySelector<HTMLButtonElement>(
        "[data-slot='aui_filter-add-hint']",
      )!;
      expect(hint.textContent).toBe('Click to add "zzz-no-match"');
      expect(createProfileMock).not.toHaveBeenCalled();
      await fireClick(hint);
      expect(createProfileMock).toHaveBeenCalledTimes(1);
      expect(createProfileMock).toHaveBeenCalledWith("zzz-no-match");
      expect(input.value).toBe("");

      await type("Research");
      expect(addButton.disabled).toBe(false);
      await fireClick(addButton);
      expect(createProfileMock).toHaveBeenCalledTimes(2);
      expect(createProfileMock).toHaveBeenLastCalledWith("Research");
      expect(input.value).toBe("");
      expect(
        host.querySelector("[data-slot='aui_profile-row-p4']"),
      ).not.toBeNull();
    } finally {
      await unmount();
    }
  });

  it("subpage renames on Enter, edits avatar through shared controls and hides preview when unset", async () => {
    const { host, unmount } = await mount(
      <ProfileEditSection selectedId="p1" />,
    );
    try {
      expect(host.querySelector("[data-slot='aui_profile-avatar']")).toBeNull();

      const nameInput = host.querySelector<HTMLInputElement>(
        "[data-slot='aui_profile-name']",
      )!;
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!;
      await act(async () => {
        setter.call(nameInput, "Home");
        nameInput.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        nameInput.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
        );
      });
      expect(renameProfileMock).toHaveBeenCalledWith("p1", "Home");
      expect(
        host.querySelector("[data-slot='aui_profile-set-default']"),
      ).toBeNull();

      const emojiInput = host.querySelector<HTMLInputElement>(
        "[data-slot='aui_profile-avatar-emoji']",
      )!;
      await act(async () => {
        setter.call(emojiInput, "🦊");
        emojiInput.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(setProfileAvatarMock).toHaveBeenCalledWith(
        "p1",
        expect.stringMatching(/^twemoji:/),
      );
      expect(
        host.querySelector("[data-slot='aui_profile-avatar']"),
      ).not.toBeNull();

      await fireClick(
        host.querySelector("[data-slot='aui_profile-avatar-clear']"),
      );
      expect(setProfileAvatarMock).toHaveBeenLastCalledWith("p1", undefined);
      expect(host.querySelector("[data-slot='aui_profile-avatar']")).toBeNull();
    } finally {
      await unmount();
    }
  });
});
