// @vitest-environment happy-dom

/** Regression: Agent Edit's default Model picker must expose an explicit
 *  "Last Used" entry in the dropdown — a hidden second-click deselect alone
 *  leaves no way to find how to return to defaultModel=undefined. */

import { describe, expect, it, vi } from "vitest";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ModelPicker } from "./model-selector";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const groups = [
  {
    heading: "Demo",
    models: [
      { id: "demo/showcase", name: "showcase" },
      { id: "demo/other", name: "other" },
    ],
  },
];

const Harness = ({ onChange }: { onChange: (value: string) => void }) => {
  const [value, setValue] = useState("demo/showcase");
  return (
    <ModelPicker
      groups={groups}
      allowDeselect
      placeholder="Last Used"
      value={value}
      onValueChange={(next) => {
        onChange(next);
        setValue(next);
      }}
    />
  );
};

const click = async (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => {
    el!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    el!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    el!.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    el!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
};

const labelOfTrigger = () =>
  document.body.querySelector("[data-slot='model-selector-value']")
    ?.textContent;

describe("ModelPicker Last Used option", () => {
  it("clears to placeholder from an explicit list entry without affecting plain allowDeselect", async () => {
    const onChange = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    let root: Root | undefined;
    await act(async () => {
      root = createRoot(host);
      root.render(<Harness onChange={onChange} />);
    });
    try {
      const trigger = document.body.querySelector(
        "[data-slot='model-selector-trigger']",
      );
      expect(labelOfTrigger()).toBe("showcase");

      await click(trigger);
      const lastUsed = document.body.querySelector(
        "[data-slot='model-selector-last-used']",
      );
      expect(lastUsed?.textContent).toBe("Last Used");

      // Same group wrapper (p-1.5 inset) and row classes as model items, so
      // text, highlight pill and checkmark align and spacing matches groups.
      const showcaseItem = document.body.querySelector(
        "[data-slot='model-selector-item']",
      );
      expect(lastUsed?.parentElement?.getAttribute("data-slot")).toBe(
        showcaseItem?.parentElement?.getAttribute("data-slot"),
      );
      expect(lastUsed?.className).toBe(showcaseItem?.className);

      await click(lastUsed);
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith("");
      expect(labelOfTrigger()).toBe("Last Used");

      await click(trigger);
      const items = document.body.querySelectorAll(
        "[data-slot='model-selector-item']",
      );
      expect(items.length).toBe(2);
      await click(items[1]);
      expect(onChange).toHaveBeenLastCalledWith("demo/other");
      expect(labelOfTrigger()).toBe("other");

      // Namer passes no placeholder: its unset state means "use first user
      // message as title", never Last Used, so it must get no clear row.
      await act(async () => {
        root?.render(
          <ModelPicker
            groups={groups}
            allowDeselect
            defaultValue=""
            onValueChange={() => {}}
          />,
        );
      });
      await click(
        document.body.querySelector("[data-slot='model-selector-trigger']"),
      );
      expect(
        document.body.querySelector("[data-slot='model-selector-last-used']"),
      ).toBeNull();
    } finally {
      await act(async () => root?.unmount());
      host.remove();
    }
  });
});
