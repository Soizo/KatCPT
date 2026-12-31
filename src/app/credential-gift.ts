/** Gift a credential from one Profile to another without removing it from
 * the source Profile. The secret is copied inside Rust's locked encrypted
 * store (`copy_secret`) into the target Profile's own canonical keyRef, then
 * the target's YAML/settings are committed through `applyAndPersist` CAS.
 * Pure planning helpers stay separate from the secret checks so conflict and
 * endpoint rules are unit-testable without touching the keychain. */

import i18n from "./i18n";
import { normalizeBaseUrl, providerBaseUrl } from "./provider-endpoints";
import {
  copyProviderKey,
  githubConnectRefFor,
  gmailAccountRefFor,
  hasProviderKey,
  mailAccountRefFor,
  providerKeyRefFor,
  searchKeyRefFor,
  ttsKeyRefFor,
} from "./provider-keys";
import { nextAccountId } from "./connect-accounts";
import {
  applyAndPersist,
  readUserData,
  reloadUserData,
  type GmailAccount,
  type MailAccount,
  type Profile,
  type Provider,
  type SearchSource,
  type UserData,
} from "./user-data";

const KEYED_SEARCH: readonly SearchSource["kind"][] = [
  "exa",
  "firecrawl",
  "tavily",
  "http",
];

export type CredentialGiftSource =
  | { kind: "provider"; sourceProfileId: string; providerId: string }
  | { kind: "search"; sourceProfileId: string; sourceId: string }
  | { kind: "tts"; sourceProfileId: string }
  | { kind: "github"; sourceProfileId: string }
  | { kind: "mail"; sourceProfileId: string; accountId: string }
  | { kind: "gmail"; sourceProfileId: string; accountId: string };

export type CredentialGiftSpec = CredentialGiftSource & {
  targetProfileId: string;
};

export type GiftConfirmReason = "targetKey" | "ttsEndpoint";

export type CredentialGiftPlan = {
  sourceRef: string;
  targetRef: string;
  nextData: UserData;
  confirmReasons: GiftConfirmReason[];
  itemName: string;
  targetName: string;
};

export class GiftNeedsConfirmationError extends Error {
  readonly plan: CredentialGiftPlan;
  constructor(plan: CredentialGiftPlan) {
    super(i18n.t("credentialGift.confirmTitle", { target: plan.targetName }));
    this.name = "GiftNeedsConfirmationError";
    this.plan = plan;
  }
}

const findSourceProfile = (
  data: UserData,
  sourceProfileId: string,
): Profile => {
  const profile = data.profiles.find((p) => p.id === sourceProfileId);
  if (!profile) throw new Error(i18n.t("profile.notFound"));
  return profile;
};

const findSourceProvider = (profile: Profile, providerId: string): Provider => {
  const provider = profile.providers.find((p) => p.id === providerId);
  if (!provider || provider.format === "demo")
    throw new Error(i18n.t("credentialGift.notFound"));
  return provider;
};

const findSourceSearch = (profile: Profile, sourceId: string): SearchSource => {
  const source = profile.prefs.search.sources.find((s) => s.id === sourceId);
  if (!source) throw new Error(i18n.t("credentialGift.notFound"));
  if (!KEYED_SEARCH.includes(source.kind))
    throw new Error(i18n.t("credentialGift.unsupportedSearch"));
  return source;
};

const findSourceGmailAccount = (
  profile: Profile,
  accountId: string,
): GmailAccount => {
  const account = profile.prefs.connect.gmail.accounts.find(
    (a) => a.id === accountId,
  );
  if (!account) throw new Error(i18n.t("credentialGift.notFound"));
  return account;
};

const findSourceMailAccount = (
  profile: Profile,
  accountId: string,
): MailAccount => {
  const account = profile.prefs.connect.mail.accounts.find(
    (a) => a.id === accountId,
  );
  if (!account) throw new Error(i18n.t("credentialGift.notFound"));
  return account;
};

/** The target account a gift updates (matched by mailbox address/username so
 * a different mailbox on the target is never clobbered), or undefined when
 * the gift will append a new account entry. */
const findTargetGmailMatch = (
  target: Profile,
  source: GmailAccount,
): GmailAccount | undefined => {
  const email = source.email?.trim().toLowerCase();
  if (!email) return undefined;
  return target.prefs.connect.gmail.accounts.find(
    (a) => a.email?.trim().toLowerCase() === email,
  );
};

const findTargetMailMatch = (
  target: Profile,
  source: MailAccount,
): MailAccount | undefined => {
  const username = source.username.trim().toLowerCase();
  if (!username) return undefined;
  return target.prefs.connect.mail.accounts.find(
    (a) => a.username.trim().toLowerCase() === username,
  );
};

/** The reference the source actually reads its secret from today. */
export const credentialGiftSourceRef = (
  data: UserData,
  source: CredentialGiftSource,
): string => {
  const profile = findSourceProfile(data, source.sourceProfileId);
  switch (source.kind) {
    case "provider": {
      const provider = findSourceProvider(profile, source.providerId);
      return provider.keyRef ?? providerKeyRefFor(profile.id, provider.id);
    }
    case "search": {
      const item = findSourceSearch(profile, source.sourceId);
      return item.keyRef ?? searchKeyRefFor(profile.id, item.id);
    }
    case "tts":
      return profile.prefs.services.tts.keyRef ?? ttsKeyRefFor(profile.id);
    case "github":
      return githubConnectRefFor(profile.id);
    case "mail": {
      const account = findSourceMailAccount(profile, source.accountId);
      return account.keyRef ?? mailAccountRefFor(profile.id, account.id);
    }
    case "gmail": {
      const account = findSourceGmailAccount(profile, source.accountId);
      return account.keyRef ?? gmailAccountRefFor(profile.id, account.id);
    }
  }
};

/** Refs whose existing secret would be replaced by this gift (the target's
 * current effective ref plus the canonical ref we write into). */
const targetCandidateRefs = (
  data: UserData,
  spec: CredentialGiftSpec,
): string[] => {
  const target = findSourceProfile(data, spec.targetProfileId);
  const refs: (string | undefined)[] = [];
  switch (spec.kind) {
    case "provider": {
      refs.push(target.providers.find((p) => p.id === spec.providerId)?.keyRef);
      refs.push(providerKeyRefFor(target.id, spec.providerId));
      break;
    }
    case "search": {
      refs.push(
        target.prefs.search.sources.find((s) => s.id === spec.sourceId)?.keyRef,
      );
      refs.push(searchKeyRefFor(target.id, spec.sourceId));
      break;
    }
    case "tts":
      refs.push(target.prefs.services.tts.keyRef, ttsKeyRefFor(target.id));
      break;
    case "github":
      refs.push(githubConnectRefFor(target.id));
      break;
    case "mail": {
      const sourceAccount = findSourceMailAccount(
        findSourceProfile(data, spec.sourceProfileId),
        spec.accountId,
      );
      const match = findTargetMailMatch(target, sourceAccount);
      if (match) {
        refs.push(match.keyRef);
        refs.push(mailAccountRefFor(target.id, match.id));
      } else {
        refs.push(
          mailAccountRefFor(
            target.id,
            nextAccountId(target.prefs.connect.mail.accounts),
          ),
        );
      }
      break;
    }
    case "gmail": {
      const sourceAccount = findSourceGmailAccount(
        findSourceProfile(data, spec.sourceProfileId),
        spec.accountId,
      );
      const match = findTargetGmailMatch(target, sourceAccount);
      if (match) {
        refs.push(match.keyRef);
        refs.push(gmailAccountRefFor(target.id, match.id));
      } else {
        refs.push(
          gmailAccountRefFor(
            target.id,
            nextAccountId(target.prefs.connect.gmail.accounts),
          ),
        );
      }
      break;
    }
  }
  return [...new Set(refs.filter((r): r is string => Boolean(r)))];
};

/** Pure target config update. Existing providers/search sources only get a
 * new `keyRef` (and secret); mismatched endpoints are refused rather than
 * leaking a source key to another server or clobbering target settings. */
export const buildCredentialGiftPlan = (
  data: UserData,
  spec: CredentialGiftSpec,
  targetHasKey: boolean,
): CredentialGiftPlan => {
  if (spec.sourceProfileId === spec.targetProfileId)
    throw new Error(i18n.t("credentialGift.selfTarget"));
  const sourceProfile = findSourceProfile(data, spec.sourceProfileId);
  const targetProfile = findSourceProfile(data, spec.targetProfileId);
  const sourceRef = credentialGiftSourceRef(data, spec);

  let targetRef: string;
  let itemName: string;
  let nextTarget: Profile;
  const confirmReasons: GiftConfirmReason[] = targetHasKey ? ["targetKey"] : [];

  switch (spec.kind) {
    case "provider": {
      const sp = findSourceProvider(sourceProfile, spec.providerId);
      const tp = targetProfile.providers.find((p) => p.id === sp.id);
      targetRef = providerKeyRefFor(targetProfile.id, sp.id);
      let providers: Provider[];
      if (tp) {
        if (
          tp.format !== sp.format ||
          providerBaseUrl(tp) !== providerBaseUrl(sp)
        )
          throw new Error(i18n.t("credentialGift.endpointMismatch"));
        providers = targetProfile.providers.map((p) =>
          p.id === tp.id ? { ...p, keyRef: targetRef } : p,
        );
        itemName = tp.name || sp.name;
      } else {
        providers = [
          ...targetProfile.providers,
          { ...structuredClone(sp), keyRef: targetRef },
        ];
        itemName = sp.name;
      }
      nextTarget = { ...targetProfile, providers };
      break;
    }
    case "search": {
      const ss = findSourceSearch(sourceProfile, spec.sourceId);
      const existing = targetProfile.prefs.search.sources.find(
        (s) => s.id === ss.id,
      );
      let sources: SearchSource[];
      if (existing) {
        if (
          existing.kind !== ss.kind ||
          (existing.url ?? "") !== (ss.url ?? "")
        )
          throw new Error(i18n.t("credentialGift.searchMismatch"));
        targetRef = searchKeyRefFor(targetProfile.id, existing.id);
        sources = targetProfile.prefs.search.sources.map((s) =>
          s.id === existing.id ? { ...s, keyRef: targetRef } : s,
        );
        itemName =
          existing.name?.trim() || i18n.t(`search.provider.${existing.kind}`);
      } else {
        targetRef = searchKeyRefFor(targetProfile.id, ss.id);
        const added: SearchSource = {
          ...structuredClone(ss),
          keyRef: targetRef,
        };
        sources = [...targetProfile.prefs.search.sources, added];
        itemName = ss.name?.trim() || i18n.t(`search.provider.${ss.kind}`);
      }
      nextTarget = {
        ...targetProfile,
        prefs: {
          ...targetProfile.prefs,
          search: { ...targetProfile.prefs.search, sources },
        },
      };
      break;
    }
    case "tts": {
      const st = sourceProfile.prefs.services.tts;
      const tt = targetProfile.prefs.services.tts;
      targetRef = ttsKeyRefFor(targetProfile.id);
      const endpointDiffers =
        normalizeBaseUrl(st.baseUrl.trim()) !==
        normalizeBaseUrl(tt.baseUrl.trim());
      if (endpointDiffers) confirmReasons.push("ttsEndpoint");
      nextTarget = {
        ...targetProfile,
        prefs: {
          ...targetProfile.prefs,
          services: {
            ...targetProfile.prefs.services,
            tts: {
              ...tt,
              keyRef: targetRef,
              ...(endpointDiffers
                ? { baseUrl: st.baseUrl, model: st.model }
                : {}),
            },
          },
        },
      };
      itemName = i18n.t("preferences.service.tts");
      break;
    }
    case "github":
      targetRef = githubConnectRefFor(targetProfile.id);
      nextTarget = {
        ...targetProfile,
        prefs: {
          ...targetProfile.prefs,
          connect: {
            ...targetProfile.prefs.connect,
            github: { ...targetProfile.prefs.connect.github, enabled: true },
          },
        },
      };
      itemName = i18n.t("connect.github");
      break;
    case "mail": {
      const sourceMail = findSourceMailAccount(sourceProfile, spec.accountId);
      const match = findTargetMailMatch(targetProfile, sourceMail);
      const accounts = targetProfile.prefs.connect.mail.accounts;
      let nextAccounts: MailAccount[];
      if (match) {
        targetRef = mailAccountRefFor(targetProfile.id, match.id);
        nextAccounts = accounts.map((a) =>
          a.id === match.id
            ? {
                id: match.id,
                enabled: true,
                backend: sourceMail.backend,
                server: sourceMail.server,
                username: sourceMail.username,
                keyRef: targetRef,
                ...((match.name ?? sourceMail.name)
                  ? { name: (match.name ?? sourceMail.name)! }
                  : {}),
              }
            : a,
        );
      } else {
        const id = nextAccountId(accounts);
        targetRef = mailAccountRefFor(targetProfile.id, id);
        nextAccounts = [
          ...accounts,
          {
            id,
            enabled: true,
            backend: sourceMail.backend,
            server: sourceMail.server,
            username: sourceMail.username,
            keyRef: targetRef,
            ...(sourceMail.name ? { name: sourceMail.name } : {}),
          },
        ];
      }
      nextTarget = {
        ...targetProfile,
        prefs: {
          ...targetProfile.prefs,
          connect: {
            ...targetProfile.prefs.connect,
            mail: { accounts: nextAccounts },
          },
        },
      };
      itemName = sourceMail.username;
      break;
    }
    case "gmail": {
      const sourceGmail = findSourceGmailAccount(sourceProfile, spec.accountId);
      const match = findTargetGmailMatch(targetProfile, sourceGmail);
      const accounts = targetProfile.prefs.connect.gmail.accounts;
      let nextAccounts: GmailAccount[];
      if (match) {
        targetRef = gmailAccountRefFor(targetProfile.id, match.id);
        const name = match.name ?? sourceGmail.name;
        nextAccounts = accounts.map((a) =>
          a.id === match.id
            ? {
                id: match.id,
                enabled: true,
                ...(name ? { name } : {}),
                ...(sourceGmail.email
                  ? { email: sourceGmail.email }
                  : match.email
                    ? { email: match.email }
                    : {}),
                keyRef: targetRef,
              }
            : a,
        );
      } else {
        const id = nextAccountId(accounts);
        targetRef = gmailAccountRefFor(targetProfile.id, id);
        nextAccounts = [
          ...accounts,
          {
            id,
            enabled: true,
            ...(sourceGmail.name ? { name: sourceGmail.name } : {}),
            ...(sourceGmail.email ? { email: sourceGmail.email } : {}),
            keyRef: targetRef,
          },
        ];
      }
      nextTarget = {
        ...targetProfile,
        prefs: {
          ...targetProfile.prefs,
          connect: {
            ...targetProfile.prefs.connect,
            gmail: { accounts: nextAccounts },
          },
        },
      };
      itemName =
        sourceGmail.email || sourceGmail.name || i18n.t("connect.gmail");
      break;
    }
  }

  return {
    sourceRef,
    targetRef,
    nextData: {
      ...data,
      profiles: data.profiles.map((p) =>
        p.id === targetProfile.id ? nextTarget : p,
      ),
    },
    confirmReasons,
    itemName,
    targetName: targetProfile.name,
  };
};

/** Re-read live data and key existence so a confirmation shown seconds ago
 * never authorizes a different overwrite. */
export const inspectCredentialGift = async (
  spec: CredentialGiftSpec,
): Promise<CredentialGiftPlan> => {
  if (spec.sourceProfileId === spec.targetProfileId)
    throw new Error(i18n.t("credentialGift.selfTarget"));
  const data = readUserData();
  findSourceProfile(data, spec.targetProfileId);
  const sourceRef = credentialGiftSourceRef(data, spec);
  if (!(await hasProviderKey(sourceRef)))
    throw new Error(i18n.t("credentialGift.noSourceKey"));
  const checks = await Promise.all(
    targetCandidateRefs(data, spec).map((ref) => hasProviderKey(ref)),
  );
  return buildCredentialGiftPlan(data, spec, checks.some(Boolean));
};

/** Copy the secret first, then commit the target's YAML. If YAML CAS fails,
 * the target keeps its previous `keyRef` (its old key untouched) and we reload
 * disk truth instead of leaving an uncommitted gift in memory. */
export const executeCredentialGift = async (
  spec: CredentialGiftSpec,
  options: { confirmOverwrite: boolean },
): Promise<void> => {
  const plan = await inspectCredentialGift(spec);
  if (plan.confirmReasons.length > 0 && !options.confirmOverwrite)
    throw new GiftNeedsConfirmationError(plan);

  const copied = await copyProviderKey(plan.sourceRef, plan.targetRef);
  if (!copied) throw new Error(i18n.t("credentialGift.copyFailed"));
  const ok = await applyAndPersist(plan.nextData);
  if (!ok) {
    await reloadUserData().catch(() => {});
    throw new Error(i18n.t("credentialGift.saveFailed"));
  }
};
