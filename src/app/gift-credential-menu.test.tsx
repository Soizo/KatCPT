// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import "./i18n";
import { GiftCredentialMenu } from "./gift-credential-menu";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const profiles = [
  { id: "p1", name: "Current" },
  { id: "p2", name: "Work" },
  { id: "p3", name: "Personal" },
  { id: "p4", name: "Mismatch" },
];

const executeMock = vi.fn(async (..._args: unknown[]) => {});
const hasKeyMock = vi.fn(async (_ref: string) => true);

vi.mock("./user-data", async (importOriginal) => {
  const orig = await importOriginal<typeof import("./user-data")>();
  return {
    ...orig,
    listProfiles: () => profiles,
    subscribeUserData: () => () => {},
    readUserData: () => ({}),
    hasProviderKey: (ref: string) => hasKeyMock(ref),
  };
});

vi.mock("./credential-gift", async (importOriginal) => {
  const orig = await importOriginal<typeof import("./credential-gift")>();
  return {
    ...orig,
    credentialGiftSourceRef: () => "secret-ref",
    inspectCredentialGift: vi.fn(async (spec: { targetProfileId: string }) => {
      if (spec.targetProfileId === "p4") throw new Error("endpoint mismatch");
      return {
        sourceRef: "secret-ref",
        targetRef: `secret-${spec.targetProfileId}`,
        nextData: {},
        confirmReasons: spec.targetProfileId === "p2" ? ["targetKey"] : [],
        itemName: "GitHub",
        targetName:
          profiles.find((p) => p.id === spec.targetProfileId)?.name ?? "",
      };
    }),
    executeCredentialGift: (...args: unknown[]) => executeMock(...args),
  };
});

const flush = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

describe("GiftCredentialMenu", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    hasKeyMock.mockResolvedValue(true);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    executeMock.mockClear();
  });

  it("lists target hints and pins overwrite confirmation to the clicked target Profile", async () => {
    await act(async () => {
      root.render(
        <GiftCredentialMenu
          source={{ kind: "github", sourceProfileId: "p1" }}
          dataSlot="aui_test-gift"
        />,
      );
      await flush();
    });

    const trigger = host.querySelector<HTMLButtonElement>(
      'button[data-slot="aui_test-gift"]',
    )!;
    expect(trigger).not.toBeNull();
    expect(host.querySelector("button button")).toBeNull();

    await act(async () => {
      trigger.click();
      await flush();
    });
    const menu = document.querySelector('[data-slot="aui_test-gift-menu"]');
    expect(menu?.textContent).toContain("Copy to Profile");
    expect(menu?.textContent).toContain("New");
    expect(menu?.textContent).toContain("Replace");
    expect(menu?.textContent).toContain("Incompatible");
    expect(
      document
        .querySelector('[data-slot="aui_test-gift-target-p4"]')
        ?.getAttribute("aria-disabled"),
    ).toBe("true");

    // Direct copy into a target without an existing key: no dialog.
    await act(async () => {
      (
        document.querySelector(
          '[data-slot="aui_test-gift-target-p3"]',
        ) as HTMLElement
      ).click();
      await flush(50);
    });
    expect(executeMock).toHaveBeenCalledTimes(1);
    expect(executeMock.mock.calls[0]).toEqual([
      { kind: "github", sourceProfileId: "p1", targetProfileId: "p3" },
      { confirmOverwrite: false },
    ]);
    expect(
      document.querySelector('[data-slot="aui_test-gift-confirm-dialog"]'),
    ).toBeNull();

    // Replacing an existing target key requires confirmation and writes only
    // to the target chosen on the menu item.
    await act(async () => {
      trigger.click();
      await flush(50);
      (
        document.querySelector(
          '[data-slot="aui_test-gift-target-p2"]',
        ) as HTMLElement
      ).click();
      await flush(50);
    });
    const dialog = document.querySelector(
      '[data-slot="aui_test-gift-confirm-dialog"]',
    );
    expect(dialog?.textContent).toContain("Replace key on Work?");
    const confirm = Array.from(dialog!.querySelectorAll("button")).find(
      (b) => b.textContent === "Replace and Copy",
    )!;
    await act(async () => {
      confirm.click();
      await flush(50);
    });
    expect(executeMock).toHaveBeenCalledTimes(2);
    expect(executeMock.mock.calls[1]).toEqual([
      { kind: "github", sourceProfileId: "p1", targetProfileId: "p2" },
      { confirmOverwrite: true },
    ]);
    expect(
      document.querySelector('[data-slot="aui_test-gift-confirm-dialog"]'),
    ).toBeNull();
  });

  it("renders nothing inside the InputGroup when there is no stored source secret", async () => {
    hasKeyMock.mockResolvedValue(false);
    await act(async () => {
      root.render(
        <InputGroup>
          <InputGroupInput placeholder="key" />
          <InputGroupAddon align="inline-end">
            <GiftCredentialMenu
              source={{ kind: "tts", sourceProfileId: "p1" }}
              dataSlot="aui_tts-gift-key"
              inInputGroup
            />
          </InputGroupAddon>
        </InputGroup>,
      );
      await flush();
    });
    expect(host.querySelectorAll("button")).toHaveLength(0);
  });
});
