/** Thin keychain wrappers: secrets move between the UI and the OS keychain
 * and never enter the document or a transcript. */

import { invoke } from "@tauri-apps/api/core";
import { activeProfile, readUserData } from "./user-data-state";

/** Keychain references are path-safe names, scoped by profile so two
 * profiles can hold different keys for the same catalog provider. */
export const providerKeyRef = (providerId: string): string =>
  `provider-${activeProfile(readUserData()).id}-${providerId}`;

/** Search-source keys are scoped by profile and by source instance, so two
 * instances of one kind (or two profiles) keep separate keys. */
export const searchKeyRef = (instanceId: string): string =>
  `search-${activeProfile(readUserData()).id}-${instanceId}`;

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

/** Connector secrets are scoped like provider keys, so two profiles can use
 * different GitHub accounts. The token never enters the document. */
export const githubConnectRef = (): string =>
  `connect-${activeProfile(readUserData()).id}-github`;

/** The read-aloud speech key is profile-scoped; the YAML holds only keyRef. */
export const ttsKeyRef = (): string =>
  `tts-${activeProfile(readUserData()).id}`;

export const setGithubConnectToken = (reference: string, secret: string) =>
  invoke<void>("set_secret", { reference, secret });

export const removeGithubConnectToken = (reference: string) =>
  invoke<void>("remove_secret", { reference });
