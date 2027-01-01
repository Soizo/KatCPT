// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./i18n";
import { GeneralSection } from "./general-section";
import { DEFAULT_PREFS } from "./defaults";
import type { Profile } from "./user-data-schema";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const profile = (id: string, name: string): Profile =>
  ({ id, name, prefs: DEFAULT_PREFS }) as Profile;

describe("GeneralSection appearance follow", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("locks only APPEARANCE_FIELDS while keeping sidebar and auto-compact editable", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const onPrefsChange = vi.fn();
    const profiles = [profile("p1", "Personal"), profile("p2", "Work")];

    const renderWith = async (appearanceSourceId: string | undefined) => {
      await act(async () => {
        root.render(
          <GeneralSection
            prefs={{ ...DEFAULT_PREFS, appearanceSourceId }}
            profiles={profiles}
            targetProfileId="p1"
            onPrefsChange={onPrefsChange}
            onAppearanceFollowChange={() => {}}
          />,
        );
      });
    };

    await renderWith("p2");

    const themeTrigger = host.querySelector(
      '[data-slot="aui_preferences-theme"]',
    );
    const languageTrigger = host.querySelector("#aui-preferences-language");
    expect(
      host.querySelectorAll('[data-slot="aui_preferences-section-card"]'),
    ).toHaveLength(2);
    expect(themeTrigger?.closest("fieldset[disabled]")).not.toBeNull();
    expect(languageTrigger?.closest("fieldset[disabled]")).not.toBeNull();

    const sidebarSwitch = host.querySelector<HTMLButtonElement>(
      "#aui-preferences-sidebar-collapsed",
    )!;
    const compactSwitch = host.querySelector("#aui-preferences-auto-compact");
    expect(sidebarSwitch.closest("fieldset[disabled]")).toBeNull();
    expect(compactSwitch?.closest("fieldset[disabled]")).toBeNull();
    expect(
      host.querySelector('[data-help-key="appearanceFollow"]'),
    ).not.toBeNull();

    await act(async () => {
      sidebarSwitch.click();
    });
    expect(onPrefsChange).toHaveBeenCalledWith(
      expect.objectContaining({
        sidebarCollapsed: !DEFAULT_PREFS.sidebarCollapsed,
      }),
    );

    await renderWith(undefined);
    expect(host.querySelector("fieldset[disabled]")).toBeNull();
    expect(host.querySelector('[data-help-key="appearanceFollow"]')).toBeNull();

    await act(async () => {
      root.unmount();
    });
  });
});
