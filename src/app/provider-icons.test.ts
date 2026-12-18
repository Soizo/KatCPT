/** Provider icon resolution: brand marks, shared variants, and the generic
 * fallback for the long tail of models.dev resellers; plus the search
 * sources' brand marks and their sprite. */

import { describe, expect, it } from "vitest";
import searchSprite from "./search-icons/sprite.svg?raw";
import { providerIconId } from "./provider-icons";
import {
  SEARCH_BRAND_KINDS,
  SEARCH_GENERIC_KINDS,
  searchProviderIconId,
} from "./search-provider-icons";
import { SEARCH_PROVIDERS } from "./user-data-schema";

describe("provider icons", () => {
  it("uses the sprite mark or maps a catalog variant onto its brand", () => {
    expect(providerIconId("openai")).toBe("openai");
    expect(providerIconId("deepseek")).toBe("deepseek");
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

describe("search provider icons", () => {
  it("splits every search kind into a brand mark or a generic icon", () => {
    const branded = SEARCH_PROVIDERS.filter((kind) =>
      searchProviderIconId(kind),
    );
    const generic = SEARCH_PROVIDERS.filter(
      (kind) => !searchProviderIconId(kind),
    );
    expect(branded).toEqual(SEARCH_BRAND_KINDS);
    expect(generic).toEqual(SEARCH_GENERIC_KINDS);
  });

  it("every branded kind has a sprite symbol to paint", () => {
    for (const kind of SEARCH_BRAND_KINDS)
      expect(searchSprite).toContain(`id="${kind}"`);
  });
});
