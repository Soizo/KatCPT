/** Provider icon resolution: brand marks, shared variants, and the generic
 * fallback for the long tail of models.dev resellers. */

import { describe, expect, it } from "vitest";
import { providerIconId } from "./provider-icons";

describe("provider icons", () => {
  it("uses the provider's own mark when the sprite has one", () => {
    expect(providerIconId("openai")).toBe("openai");
    expect(providerIconId("deepseek")).toBe("deepseek");
    expect(providerIconId("google-vertex")).toBe("google-vertex");
  });

  it("maps catalog variants onto their brand mark", () => {
    expect(providerIconId("alibaba-token-plan-cn")).toBe("alibaba-cn");
    expect(providerIconId("kimi-code-plan-global")).toBe("kimi-for-coding");
    expect(providerIconId("tencent-token-plan-intl")).toBe("tencent");
    expect(providerIconId("xiaomi-token-plan-sgp")).toBe("xiaomi");
  });

  it("falls back to the generic sparkle for unknown and custom ids", () => {
    expect(providerIconId("custom-1")).toBe("synthetic");
    expect(providerIconId("some-reseller")).toBe("synthetic");
  });
});
