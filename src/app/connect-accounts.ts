/** Pure helpers shared by multi-account Mail/Gmail prefs, tools and UI. */

export const ACCOUNT_ID_MAX_LENGTH = 32;
const ACCOUNT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const SECRET_REF_PATTERN = /^[A-Za-z0-9._-]+$/;

/** Account ids become part of keychain/secret refs and Rust `safe_name`
 * path components, so keep them short and strictly alphanumeric. */
export const isValidAccountId = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= ACCOUNT_ID_MAX_LENGTH &&
  ACCOUNT_ID_PATTERN.test(value);

export const isValidSecretRef = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= 128 &&
  SECRET_REF_PATTERN.test(value);

/** The first account uses `"default"` (so its canonical secret ref is the
 * legacy `connect-<pid>-gmail` / `connect-<pid>-mail` key and existing
 * credentials never need copying); later accounts get `account-2`, … */
export const nextAccountId = (accounts: readonly { id: string }[]): string => {
  const used = new Set(accounts.map((a) => a.id));
  if (!used.has("default")) return "default";
  for (let n = 2; n < 1000; n++) {
    const candidate = `account-${n}`;
    if (!used.has(candidate)) return candidate;
  }
  return `account-${crypto.randomUUID().slice(0, 8)}`;
};

export const hasControlChars = (value: string): boolean => {
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code <= 31 || code === 127) return true;
  }
  return false;
};

export const cleanOptionalAccountText = (
  value: unknown,
  maxLength: number,
): string | undefined => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength || hasControlChars(trimmed))
    return undefined;
  return trimmed;
};

export type AccountSelectorFields = {
  id: string;
  name?: string;
  email?: string;
  username?: string;
};

/** The label users recognize first: the actual mailbox address when known. */
export const accountPrimaryLabel = (a: AccountSelectorFields): string =>
  a.email?.trim() || a.username?.trim() || a.name?.trim() || a.id;

export const accountCustomLabel = (
  a: AccountSelectorFields,
): string | undefined => {
  const name = a.name?.trim();
  return name && name.toLowerCase() !== accountPrimaryLabel(a).toLowerCase()
    ? name
    : undefined;
};

const matchAccountByToken = <T extends AccountSelectorFields>(
  accounts: readonly T[],
  query: string,
): T | undefined => {
  const byAddress = accounts.find(
    (a) =>
      a.email?.trim().toLowerCase() === query ||
      a.username?.trim().toLowerCase() === query,
  );
  if (byAddress) return byAddress;

  const byId = accounts.find((a) => a.id.toLowerCase() === query);
  if (byId) return byId;

  return accounts.find((a) => a.name?.trim().toLowerCase() === query);
};

/** Resolve the model-facing `account` argument against the tool's enabled
 * accounts. Omitted/blank or `"all"` targets every enabled account at once;
 * explicit values (one string, comma-separated list or string array) select a
 * subset. Each token matches email/username first, then id, then custom name,
 * case-insensitively (a whole-string match beats comma splitting). Unknown
 * tokens fail the whole call so no requested mailbox is silently skipped. */
export const selectTargetAccounts = <T extends AccountSelectorFields>(
  accounts: readonly T[],
  selector: string | readonly string[] | undefined,
): { targets: T[]; error?: string } => {
  if (accounts.length === 0)
    return {
      targets: [],
      error: "No enabled account is available for this tool.",
    };
  const rawTokens = (
    selector === undefined
      ? []
      : typeof selector === "string"
        ? [selector]
        : selector
  )
    .map((part) => part.trim())
    .filter(Boolean);
  if (rawTokens.length === 0) return { targets: [...accounts] };

  const matchedIds = new Set<string>();
  const unknown: string[] = [];
  const addOne = (token: string) => {
    const hit = matchAccountByToken(accounts, token.toLowerCase());
    if (hit) matchedIds.add(hit.id);
    else unknown.push(token);
  };

  for (const raw of rawTokens) {
    const lower = raw.toLowerCase();
    if (lower === "all") {
      for (const a of accounts) matchedIds.add(a.id);
      continue;
    }
    const whole = matchAccountByToken(accounts, lower);
    if (whole) {
      matchedIds.add(whole.id);
      continue;
    }
    if (raw.includes(",")) {
      for (const part of raw.split(",")) {
        const trimmed = part.trim();
        if (!trimmed) continue;
        if (trimmed.toLowerCase() === "all")
          for (const a of accounts) matchedIds.add(a.id);
        else addOne(trimmed);
      }
      continue;
    }
    unknown.push(raw);
  }

  if (unknown.length > 0) {
    const choices = accounts.map((a) => accountPrimaryLabel(a)).join(", ");
    return {
      targets: [],
      error: `Unknown account${unknown.length > 1 ? "s" : ""} ${unknown
        .map((u) => `"${u}"`)
        .join(
          ", ",
        )}. Available accounts: ${choices}. Omit "account" (or pass "all") to apply the filter across all enabled accounts.`,
    };
  }

  if (matchedIds.size === 0) return { targets: [...accounts] };
  return { targets: accounts.filter((a) => matchedIds.has(a.id)) };
};
