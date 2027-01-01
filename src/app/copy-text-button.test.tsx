// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./i18n";
import { CopyTextButton } from "./copy-text-button";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

describe("CopyTextButton", () => {
  beforeEach(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn(async () => {}) },
    });
  });

  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("writes the value to the clipboard on click and reports Copied status", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<CopyTextButton text="gwscli 1.0.24.1047115588" />);
    });

    const button = host.querySelector("button")!;
    expect(button.textContent).toContain("gwscli 1.0.24.1047115588");
    await act(async () => {
      button.click();
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      "gwscli 1.0.24.1047115588",
    );
    expect(host.querySelector('[role="status"]')?.textContent).toBe("Copied");
    expect(
      host.querySelector('[data-slot="aui_copy-text-button-check"]'),
    ).not.toBeNull();
    expect(host.querySelector('[data-slot="tooltip"]')).toBeNull();

    await act(async () => {
      root.unmount();
    });
  });

  it("renders plain non-interactive text without a button when disabled or blank", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<CopyTextButton text="Checking…" disabled />);
    });

    expect(host.querySelector("button")).toBeNull();
    const span = host.querySelector("span")!;
    expect(span.textContent).toBe("Checking…");
    expect(span.className).not.toContain("hover:");
    expect(span.className).toContain("pointer-events-none");

    await act(async () => {
      root.render(<CopyTextButton text="   " />);
    });
    expect(host.querySelector("button")).toBeNull();
    expect(host.textContent).toBe("   ");

    await act(async () => {
      root.unmount();
    });
  });
});
