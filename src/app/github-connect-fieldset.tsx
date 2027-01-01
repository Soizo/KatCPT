/** Preferences → Connect → GitHub: gh CLI with a fine-grained read-only token. */

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { invoke } from "@tauri-apps/api/core";
import { GitHubIcon } from "@/components/icons/github";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { errorMessage } from "./error-message";
import { openExternal } from "./external-link";
import { useFieldHistory } from "./field-history";
import { GiftCredentialMenu } from "./gift-credential-menu";
import {
  currentProfileId,
  githubConnectRef,
  readPrefs,
  removeGithubConnectToken,
  setGithubConnectToken,
  subscribeUserData,
  writePrefs,
} from "./user-data";
import { DisconnectConfirmDialog, ReadOnlyPill } from "./connect-shared";

type GithubStatus = {
  cli: boolean;
  path: string | null;
  version: string | null;
  connected: boolean;
  login: string | null;
  error: string | null;
};

const TOKEN_URL = "https://github.com/settings/personal-access-tokens/new";

export function GithubConnectFieldset() {
  const { t } = useTranslation();
  const prefs = useSyncExternalStore(subscribeUserData, readPrefs);
  const reference = githubConnectRef();
  const [status, setStatus] = useState<GithubStatus | null>(null);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  const tokenHistory = useFieldHistory("connect:github:token", token, (v) => {
    setToken(v);
    setError(null);
  });

  const refresh = useCallback(async () => {
    try {
      setStatus(await invoke<GithubStatus>("github_cli_status", { reference }));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setChecking(false);
    }
  }, [reference]);

  useEffect(() => {
    let active = true;
    invoke<GithubStatus>("github_cli_status", { reference })
      .then((next) => {
        if (active) setStatus(next);
      })
      .catch((cause) => {
        if (active) setError(errorMessage(cause));
      })
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [reference]);

  useEffect(() => {
    if (!status || status.connected === prefs.connect.github.enabled) return;
    const current = readPrefs();
    writePrefs({
      ...current,
      connect: {
        ...current.connect,
        github: { ...current.connect.github, enabled: status.connected },
      },
    });
  }, [status, prefs.connect.github.enabled]);

  const updateGithub = (enabled: boolean) => {
    const current = readPrefs();
    writePrefs({
      ...current,
      connect: {
        ...current.connect,
        github: { ...current.connect.github, enabled },
      },
    });
  };

  const handleConnect = async () => {
    const trimmed = token.trim();
    if (!trimmed) return;
    setBusy(true);
    setError(null);
    try {
      await invoke<string>("github_cli_check", { token: trimmed });
      await setGithubConnectToken(reference, trimmed);
      setToken("");
      updateGithub(true);
      await refresh();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    setBusy(true);
    setError(null);
    try {
      await removeGithubConnectToken(reference);
      updateGithub(false);
      await refresh();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const cliMissing = status !== null && !status.cli;
  const message = error ?? status?.error ?? null;
  const cliStatus =
    checking && status === null
      ? t("connect.github.checking")
      : status?.cli
        ? status.version
          ? t("connect.github.cliFound", { version: status.version })
          : t("connect.github.cliReady")
        : t("connect.github.cliMissing");

  return (
    <FieldSet className="gap-3" data-slot="aui_github-connect-fieldset">
      <FieldLegend className="flex items-center gap-2">
        <GitHubIcon className="size-4" />
        {t("connect.github")}
      </FieldLegend>
      <FieldGroup className="gap-3">
        <Field orientation="horizontal">
          <FieldTitle>{t("connect.github.cli")}</FieldTitle>
          <span className="text-muted-foreground text-sm">{cliStatus}</span>
          {cliMissing && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => openExternal("https://cli.github.com")}
            >
              {t("connect.github.install")}
            </Button>
          )}
        </Field>

        {status?.connected ? (
          <Field orientation="horizontal">
            <FieldTitle>{t("connect.github.account")}</FieldTitle>
            <span className="text-muted-foreground text-sm">
              {t("connect.github.connected", { login: status.login ?? "" })}
            </span>
            <div className="flex items-center gap-2">
              <ReadOnlyPill />
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                className="hover:text-destructive"
                onClick={() => setConfirmDisconnect(true)}
              >
                {t("connect.github.disconnect")}
              </Button>
              <GiftCredentialMenu
                source={{ kind: "github", sourceProfileId: currentProfileId() }}
                refreshKey={status?.connected ?? false}
                dataSlot="aui_github-gift-token"
                onError={setError}
              />
            </div>
          </Field>
        ) : (
          <>
            <Field orientation="vertical">
              <FieldLabel htmlFor="aui-connect-github-token">
                {t("connect.github.token")}
              </FieldLabel>
              <Input
                id="aui-connect-github-token"
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={token}
                {...tokenHistory}
                placeholder={t("connect.github.tokenPlaceholder")}
                disabled={busy || checking || cliMissing}
                data-slot="aui_connect-github-token"
              />
            </Field>
            <div className="flex items-center justify-between gap-3">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => openExternal(TOKEN_URL)}
              >
                {t("connect.github.createToken")}
              </Button>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  disabled={busy || checking || cliMissing || !token.trim()}
                  onClick={() => void handleConnect()}
                >
                  {busy
                    ? t("connect.github.connecting")
                    : t("connect.github.connect")}
                </Button>
                <GiftCredentialMenu
                  source={{
                    kind: "github",
                    sourceProfileId: currentProfileId(),
                  }}
                  refreshKey={status?.connected ?? false}
                  dataSlot="aui_github-gift-token"
                  onError={setError}
                />
              </div>
            </div>
          </>
        )}
        {message && <p className="text-destructive text-sm">{message}</p>}
      </FieldGroup>

      <DisconnectConfirmDialog
        open={confirmDisconnect}
        onOpenChange={setConfirmDisconnect}
        title={t("connect.github.disconnectTitle")}
        description={t("connect.github.disconnectDescription")}
        confirmLabel={t("connect.github.disconnect")}
        onConfirm={() => void handleDisconnect()}
      />
    </FieldSet>
  );
}
