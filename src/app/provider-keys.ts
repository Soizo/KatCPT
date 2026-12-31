/** Thin keychain wrappers: secrets move between the UI and the OS keychain
 * and never enter the document or a transcript. */

import { invoke } from "@tauri-apps/api/core";
import { activeProfile, readUserData } from "./user-data-state";

/** Keychain references are path-safe names, scoped by profile so two
 * profiles can hold different keys for the same catalog provider. */
export const providerKeyRefFor = (
  profileId: string,
  providerId: string,
): string => `provider-${profileId}-${providerId}`;

export const providerKeyRef = (providerId: string): string =>
  providerKeyRefFor(activeProfile(readUserData()).id, providerId);

/** Search-source keys are scoped by profile and by source instance, so two
 * instances of one kind (or two profiles) keep separate keys. */
export const searchKeyRefFor = (
  profileId: string,
  instanceId: string,
): string => `search-${profileId}-${instanceId}`;

export const searchKeyRef = (instanceId: string): string =>
  searchKeyRefFor(activeProfile(readUserData()).id, instanceId);

/** The key itself never enters the document or a transcript; these thin
 * wrappers move it between the UI and the OS keychain. */
export const setProviderKey = (reference: string, secret: string) =>
  invoke<void>("set_secret", { reference, secret });

export const hasProviderKey = (reference: string) =>
  invoke<boolean>("has_secret", { reference });

/** A masked prefix + last-four hint; the full key never reaches the webview
 * for display. */
export const providerKeyHint = (reference: string) =>
  invoke<string | null>("secret_hint", { reference });

export const getProviderKey = (reference: string) =>
  invoke<string | null>("get_secret", { reference });

export const removeProviderKey = (reference: string) =>
  invoke<void>("remove_secret", { reference });

/** Copy a secret between references inside Rust's locked encrypted store;
 * plaintext never reaches the webview and the source ref keeps its value. */
export const copyProviderKey = (fromReference: string, toReference: string) =>
  invoke<boolean>("copy_secret", {
    fromReference,
    toReference,
  });

/** Connector secrets are scoped like provider keys, so two profiles can use
 * different GitHub accounts. The token never enters the document. */
export const githubConnectRefFor = (profileId: string): string =>
  `connect-${profileId}-github`;

export const githubConnectRef = (): string =>
  githubConnectRefFor(activeProfile(readUserData()).id);

/** The read-aloud speech key is profile-scoped; the YAML holds only keyRef. */
export const ttsKeyRefFor = (profileId: string): string => `tts-${profileId}`;

export const ttsKeyRef = (): string =>
  ttsKeyRefFor(activeProfile(readUserData()).id);

export const setGithubConnectToken = (reference: string, secret: string) =>
  invoke<void>("set_secret", { reference, secret });

export const removeGithubConnectToken = (reference: string) =>
  invoke<void>("remove_secret", { reference });

/** Mail and Gmail connector secrets are likewise scoped per Profile. */
export const mailConnectRefFor = (profileId: string): string =>
  `connect-${profileId}-mail`;

export const mailConnectRef = (): string =>
  mailConnectRefFor(activeProfile(readUserData()).id);

export const setMailConnectPassword = (reference: string, secret: string) =>
  invoke<void>("set_secret", { reference, secret });

export const removeMailConnectPassword = (reference: string) =>
  invoke<void>("remove_secret", { reference });

export const gmailConnectRefFor = (profileId: string): string =>
  `connect-${profileId}-gmail`;

export const gmailConnectRef = (): string =>
  gmailConnectRefFor(activeProfile(readUserData()).id);

/** Per-account connector refs: the `"default"` account keeps the legacy
 * Profile-level ref so pre-multi-account secrets keep working in place; other
 * accounts get their own `<kind>-<accountId>` ref under the same Profile. */
export const gmailAccountRefFor = (
  profileId: string,
  accountId: string,
): string =>
  accountId === "default"
    ? gmailConnectRefFor(profileId)
    : `connect-${profileId}-gmail-${accountId}`;

export const mailAccountRefFor = (
  profileId: string,
  accountId: string,
): string =>
  accountId === "default"
    ? mailConnectRefFor(profileId)
    : `connect-${profileId}-mail-${accountId}`;
