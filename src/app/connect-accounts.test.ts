import { describe, expect, it } from "vitest";
import {
  accountCustomLabel,
  accountPrimaryLabel,
  isValidAccountId,
  nextAccountId,
  selectTargetAccounts,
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

  it("resolves model account selectors to all or a subset of mailboxes", () => {
    const accounts = [
      { id: "default", email: "alice@gmail.test", name: "Personal" },
      { id: "account-2", email: "alice@work.test", name: "Work" },
      { id: "account-3", name: "Archive" },
      { id: "account-4", name: "Cold, Vault" },
    ];
    const ids = (selector?: string | string[]) =>
      selectTargetAccounts(accounts, selector).targets.map((a) => a.id);

    // Omitted, blank or "all" targets every enabled account at once.
    const all = ["default", "account-2", "account-3", "account-4"];
    expect(ids(undefined)).toEqual(all);
    expect(ids("   ")).toEqual(all);
    expect(ids([" "])).toEqual(all);
    expect(ids("ALL")).toEqual(all);

    // Case-insensitive email beats a colliding label or id.
    expect(ids("ALICE@WORK.TEST")).toEqual(["account-2"]);
    expect(ids("account-2")).toEqual(["account-2"]);
    expect(ids("work")).toEqual(["account-2"]);

    // Multi-account subsets (arrays, comma strings, mixed case) dedupe and
    // come back in stable roster order. Whole-label match beats comma split.
    expect(ids(["Work", "ALICE@GMAIL.TEST", "work"])).toEqual([
      "default",
      "account-2",
    ]);
    expect(ids("alice@work.test, archive")).toEqual(["account-2", "account-3"]);
    expect(ids("Cold, Vault")).toEqual(["account-4"]);

    // One unknown selector fails the whole call (never silently drops a
    // requested mailbox from a shared filter) and lists valid accounts.
    const miss = selectTargetAccounts(accounts, ["Work", "nobody@nowhere"]);
    expect(miss.targets).toEqual([]);
    expect(miss.error).toContain("nobody@nowhere");
    expect(miss.error).toContain("alice@gmail.test");
    expect(miss.error).toContain("alice@work.test");
    expect(selectTargetAccounts([], undefined).error).toBeTruthy();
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
