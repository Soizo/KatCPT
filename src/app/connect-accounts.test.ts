import { describe, expect, it } from "vitest";
import {
  accountCustomLabel,
  accountPrimaryLabel,
  isValidAccountId,
  nextAccountId,
  resolveAccountSelection,
} from "./connect-accounts";

describe("connect account helpers", () => {
  it("allocates path-safe sequential ids starting with default", () => {
    expect(nextAccountId([])).toBe("default");
    expect(nextAccountId([{ id: "default" }])).toBe("account-2");
    expect(nextAccountId([{ id: "default" }, { id: "account-2" }])).toBe(
      "account-3",
    );
    expect(nextAccountId([{ id: "default" }, { id: "account-3" }])).toBe(
      "account-2",
    );
  });

  it("validates account ids for keychain refs and safe_name", () => {
    for (const good of ["default", "account-2", "A_1"]) {
      expect(isValidAccountId(good)).toBe(true);
    }
    for (const bad of [
      "",
      "-lead",
      "../escape",
      "has space",
      "slash/inside",
      "ü",
      "x".repeat(33),
      42,
      null,
    ]) {
      expect(isValidAccountId(bad)).toBe(false);
    }
  });

  it("resolves model account selectors by address, id then label", () => {
    const accounts = [
      { id: "default", email: "alice@gmail.test", name: "Personal" },
      { id: "account-2", email: "alice@work.test", name: "Work" },
      { id: "account-3", name: "Archive" },
    ];

    // Omitted or blank picks the first enabled account (default).
    expect(resolveAccountSelection(accounts, undefined).account?.id).toBe(
      "default",
    );
    expect(resolveAccountSelection(accounts, "   ").account?.id).toBe(
      "default",
    );

    // Case-insensitive email beats a colliding label or id.
    expect(
      resolveAccountSelection(accounts, "ALICE@WORK.TEST").account?.id,
    ).toBe("account-2");
    expect(resolveAccountSelection(accounts, "account-3").account?.id).toBe(
      "account-3",
    );
    expect(resolveAccountSelection(accounts, "work").account?.id).toBe(
      "account-2",
    );
    expect(resolveAccountSelection(accounts, "Archive").account?.id).toBe(
      "account-3",
    );

    // Unknown selectors name the available accounts and the default so the
    // model can self-correct in one step without guessing ids.
    const miss = resolveAccountSelection(accounts, "unknown");
    expect(miss.account).toBeUndefined();
    expect(miss.error).toContain("alice@gmail.test");
    expect(miss.error).toContain("alice@work.test");
    expect(resolveAccountSelection([], undefined).error).toBeTruthy();
  });

  it("labels accounts by mailbox address first and avoids duplicate names", () => {
    expect(
      accountPrimaryLabel({ id: "default", name: "Work", email: "w@x.test" }),
    ).toBe("w@x.test");
    expect(
      accountCustomLabel({ id: "default", name: "Work", email: "w@x.test" }),
    ).toBe("Work");
    expect(
      accountCustomLabel({ id: "default", email: "w@x.test" }),
    ).toBeUndefined();
    expect(
      accountCustomLabel({
        id: "default",
        name: "w@x.test",
        email: "w@x.test",
      }),
    ).toBeUndefined();
  });
});
