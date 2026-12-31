/** Preferences → Connect: CLI-first connectors. GitHub's connector runs the
 * user's own gh with a fine-grained read-only token kept in the keychain, so
 * the token's GitHub permissions are the read-only boundary. The page only
 * stores the token and the on/off flag; the runtime adds the tool. */

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { invoke } from "@tauri-apps/api/core";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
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
import { field } from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";
import { errorMessage } from "./error-message";
import { openExternal } from "./external-link";
import { useFieldHistory } from "./field-history";
import { GiftCredentialRow } from "./gift-credential-row";
import {
  currentProfileId,
  githubConnectRef,
  readPrefs,
  removeGithubConnectToken,
  setGithubConnectToken,
  subscribeUserData,
  writePrefs,
} from "./user-data";

type GithubStatus = {
  cli: boolean;
  path: string | null;
  version: string | null;
  connected: boolean;
  login: string | null;
  error: string | null;
};

/** Fine-grained tokens are the only GitHub token kind that can be read-only;
 * the page links straight to the form. */
const TOKEN_URL = "https://github.com/settings/personal-access-tokens/new";

export function ConnectSection() {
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

  // The keychain is the source of truth. If a token is stored, turn the tool
  // on; if it is gone or invalid, turn it off instead of leaving the model
  // calling a connector that cannot answer.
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
    <div className="flex flex-col gap-5" data-slot="aui_connect-section">
      <FieldSet className="gap-3">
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
                {t("connect.github.connected", {
                  login: status.login ?? "",
                })}
              </span>
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    field,
                    "text-muted-foreground rounded-full px-2.5 py-1 text-xs",
                  )}
                >
                  {t("connect.github.readOnly")}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  className="hover:text-destructive"
                  onClick={() => setConfirmDisconnect(true)}
                >
                  {t("connect.github.disconnect")}
                </Button>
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
                <Button
                  size="sm"
                  disabled={busy || checking || cliMissing || !token.trim()}
                  onClick={() => void handleConnect()}
                >
                  {busy
                    ? t("connect.github.connecting")
                    : t("connect.github.connect")}
                </Button>
              </div>
            </>
          )}

          <GiftCredentialRow
            source={{ kind: "github", sourceProfileId: currentProfileId() }}
            refreshKey={status?.connected ?? false}
            dataSlot="aui_github-gift-token"
          />
          {message && <p className="text-destructive text-sm">{message}</p>}
        </FieldGroup>
      </FieldSet>
      <AlertDialog
        open={confirmDisconnect}
        onOpenChange={(open) => {
          if (!open) setConfirmDisconnect(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("connect.github.disconnectTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("connect.github.disconnectDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("action.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setConfirmDisconnect(false);
                void handleDisconnect();
              }}
            >
              {t("connect.github.disconnect")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
