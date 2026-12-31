/** Preferences → Connect → Gmail: official gwscli with read-only OAuth. */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "react-i18next";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldGroup,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field";
import { GmailIcon } from "./gmail-icon";
import { errorMessage } from "./error-message";
import { openExternal } from "./external-link";
import { GiftCredentialRow } from "./gift-credential-row";
import {
  currentProfileId,
  gmailConnectRef,
  readPrefs,
  subscribeUserData,
  writePrefs,
} from "./user-data";
import { DisconnectConfirmDialog, ReadOnlyPill } from "./connect-shared";

type GmailStatus = {
  cli: boolean;
  path: string | null;
  version: string | null;
  connected: boolean;
  error: string | null;
};

const GWSCLI_URL =
  "https://developers.google.com/workspace/guides/workspace-cli";
// Google's official Personal Mode quick setup pre-selects an AI-agent Desktop
// client and enables the Workspace + MCP APIs (including Gmail).
const PERSONAL_OAUTH_SETUP_URL =
  "https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=desktop&isAgent=true";

export function GmailConnectFieldset() {
  const { t } = useTranslation();
  const prefs = useSyncExternalStore(subscribeUserData, readPrefs);
  const reference = gmailConnectRef();
  const [status, setStatus] = useState<GmailStatus | null>(null);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  const busyRef = useRef(false);
  const referenceRef = useRef(reference);
  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);
  useEffect(() => {
    referenceRef.current = reference;
  }, [reference]);

  useEffect(
    () => () => {
      if (busyRef.current) {
        void invoke("gmail_oauth_cancel", {
          reference: referenceRef.current,
        }).catch(() => {});
      }
    },
    [],
  );

  const refresh = useCallback(async () => {
    try {
      setStatus(await invoke<GmailStatus>("gmail_cli_status", { reference }));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setChecking(false);
    }
  }, [reference]);

  useEffect(() => {
    let active = true;
    invoke<GmailStatus>("gmail_cli_status", { reference })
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
    if (!status || status.connected === prefs.connect.gmail.enabled) return;
    const current = readPrefs();
    writePrefs({
      ...current,
      connect: {
        ...current.connect,
        gmail: { ...current.connect.gmail, enabled: status.connected },
      },
    });
  }, [status, prefs.connect.gmail.enabled]);

  const updateGmail = (enabled: boolean) => {
    const current = readPrefs();
    writePrefs({
      ...current,
      connect: {
        ...current.connect,
        gmail: { ...current.connect.gmail, enabled },
      },
    });
  };

  const startLogin = async (oauthClientPath: string) => {
    setBusy(true);
    setError(null);
    try {
      await invoke("gmail_oauth_login", { reference, oauthClientPath });
      updateGmail(true);
      await refresh();
    } catch (cause) {
      const message = errorMessage(cause);
      if (!message.toLowerCase().includes("cancelled")) setError(message);
    } finally {
      setBusy(false);
    }
  };

  const handleChooseOAuth = async () => {
    if (busy) return;
    setError(null);
    try {
      const path = await openDialog({
        multiple: false,
        directory: false,
        filters: [
          {
            name: t("connect.gmail.oauthFileLabel"),
            extensions: ["json"],
          },
        ],
      });
      if (typeof path === "string" && path) {
        await startLogin(path);
      }
    } catch (cause) {
      setError(errorMessage(cause));
    }
  };

  const handleDisconnect = async () => {
    setBusy(true);
    setError(null);
    try {
      await invoke("gmail_disconnect", { reference });
      updateGmail(false);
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
      ? t("connect.gmail.checking")
      : status?.cli
        ? status.version
          ? t("connect.gmail.cliFound", { version: status.version })
          : t("connect.gmail.cliReady")
        : t("connect.gmail.cliMissing");

  return (
    <FieldSet className="gap-3" data-slot="aui_gmail-connect-fieldset">
      <FieldLegend className="flex items-center gap-2">
        <GmailIcon className="size-4" />
        {t("connect.gmail")}
      </FieldLegend>
      <FieldGroup className="gap-3">
        <Field orientation="horizontal">
          <FieldTitle>{t("connect.gmail.cli")}</FieldTitle>
          <span className="text-muted-foreground text-sm">{cliStatus}</span>
          {cliMissing && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => openExternal(GWSCLI_URL)}
            >
              {t("connect.gmail.install")}
            </Button>
          )}
        </Field>

        {status?.connected ? (
          <Field orientation="horizontal">
            <FieldTitle>{t("connect.gmail.account")}</FieldTitle>
            <span className="text-muted-foreground text-sm">
              {t("connect.gmail.connected")}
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
                {t("connect.gmail.disconnect")}
              </Button>
            </div>
          </Field>
        ) : busy ? (
          <Field orientation="horizontal" className="justify-between">
            <FieldTitle>{t("connect.gmail.connecting")}</FieldTitle>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                void invoke("gmail_oauth_cancel", { reference }).catch(
                  () => {},
                );
              }}
            >
              {t("action.cancel")}
            </Button>
          </Field>
        ) : (
          <div className="flex items-center justify-between gap-3">
            <Button
              variant="ghost"
              size="sm"
              disabled={busy || checking || cliMissing}
              onClick={() => openExternal(PERSONAL_OAUTH_SETUP_URL)}
            >
              {t("connect.gmail.createOAuth")}
            </Button>
            <Button
              size="sm"
              disabled={busy || checking || cliMissing}
              onClick={() => void handleChooseOAuth()}
              data-slot="aui_connect-gmail-oauth"
            >
              {t("connect.gmail.chooseOAuth")}
            </Button>
          </div>
        )}

        <GiftCredentialRow
          source={{ kind: "gmail", sourceProfileId: currentProfileId() }}
          refreshKey={status?.connected ?? false}
          dataSlot="aui_gmail-gift-token"
        />
        {message && <p className="text-destructive text-sm">{message}</p>}
      </FieldGroup>

      <DisconnectConfirmDialog
        open={confirmDisconnect}
        onOpenChange={setConfirmDisconnect}
        title={t("connect.gmail.disconnectTitle")}
        description={t("connect.gmail.disconnectDescription")}
        confirmLabel={t("connect.gmail.disconnect")}
        onConfirm={() => void handleDisconnect()}
      />
    </FieldSet>
  );
}
