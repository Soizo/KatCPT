/** Preferences → Gmail Edit: one bound Gmail account's label, sign-in,
 * connection status, Disconnect and Copy to Profile menu. Opened from a row on
 * Preferences → Connect → Gmail. Shows the real Gmail address read back from
 * Google's read-only profile endpoint. */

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
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import { GmailIcon } from "./gmail-icon";
import { errorMessage } from "./error-message";
import { openExternal } from "./external-link";
import { useFieldHistory } from "./field-history";
import { GiftCredentialMenu } from "./gift-credential-menu";
import {
  CliStatusRow,
  DisconnectConfirmDialog,
  ReadOnlyPill,
} from "./connect-shared";
import {
  currentProfileId,
  gmailAccountRefFor,
  hasProviderKey,
  readPrefs,
  subscribeUserData,
  writePrefs,
  type GmailAccount,
} from "./user-data";

type GmailStatus = {
  cli: boolean;
  path: string | null;
  version: string | null;
  connected: boolean;
  email: string | null;
  error: string | null;
};

const GWSCLI_URL =
  "https://developers.google.com/workspace/guides/workspace-cli";
const PERSONAL_OAUTH_SETUP_URL =
  "https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=desktop&isAgent=true";

export function GmailEditSection({
  selectedId,
  onSelect,
}: {
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation();
  const prefs = useSyncExternalStore(subscribeUserData, readPrefs);
  const profileId = useSyncExternalStore(subscribeUserData, currentProfileId);
  const accounts = prefs.connect.gmail.accounts;
  const selected = accounts.find((a) => a.id === selectedId) ?? accounts[0];

  useEffect(() => {
    if (selected && selected.id !== selectedId) onSelect(selected.id);
  }, [onSelect, selected, selectedId]);

  if (!selected) {
    return (
      <p className="text-muted-foreground text-sm">
        {t("connect.gmail.empty")}
      </p>
    );
  }

  return (
    <GmailAccountEditor
      key={`${profileId}:${selected.id}`}
      account={selected}
      accounts={accounts}
      profileId={profileId}
    />
  );
}

function GmailAccountEditor({
  account,
  accounts,
  profileId,
}: {
  account: GmailAccount;
  accounts: readonly GmailAccount[];
  profileId: string;
}) {
  const { t } = useTranslation();
  const reference = account.keyRef || gmailAccountRefFor(profileId, account.id);
  const [status, setStatus] = useState<GmailStatus | null>(null);
  const [hasSecret, setHasSecret] = useState(false);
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

  const updateAccount = useCallback(
    (patch: Partial<GmailAccount>) => {
      const current = readPrefs();
      writePrefs({
        ...current,
        connect: {
          ...current.connect,
          gmail: {
            ...current.connect.gmail,
            accounts: current.connect.gmail.accounts.map((a) =>
              a.id === account.id ? { ...a, ...patch } : a,
            ),
          },
        },
      });
    },
    [account.id],
  );

  const refresh = useCallback(async () => {
    try {
      const [next, secret] = await Promise.all([
        invoke<GmailStatus>("gmail_cli_status", { reference }),
        hasProviderKey(reference).catch(() => false),
      ]);
      setStatus(next);
      setHasSecret(secret);
      if (next.email) {
        const current = readPrefs();
        const stored = current.connect.gmail.accounts.find(
          (a) => a.id === account.id,
        );
        if (stored && stored.email !== next.email) {
          updateAccount({ email: next.email });
        }
      }
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setChecking(false);
    }
  }, [reference, account.id, updateAccount]);

  useEffect(() => {
    let active = true;
    Promise.all([
      invoke<GmailStatus>("gmail_cli_status", { reference }),
      hasProviderKey(reference).catch(() => false),
    ])
      .then(([next, secret]) => {
        if (!active) return;
        setStatus(next);
        setHasSecret(secret);
        setChecking(false);
        if (next.email) {
          const current = readPrefs();
          const stored = current.connect.gmail.accounts.find(
            (a) => a.id === account.id,
          );
          if (stored && stored.email !== next.email) {
            const nextAccounts = current.connect.gmail.accounts.map((a) =>
              a.id === account.id ? { ...a, email: next.email! } : a,
            );
            writePrefs({
              ...current,
              connect: {
                ...current.connect,
                gmail: { ...current.connect.gmail, accounts: nextAccounts },
              },
            });
          }
        }
      })
      .catch((cause) => {
        if (!active) return;
        setError(errorMessage(cause));
        setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [reference, account.id]);

  const nameHistory = useFieldHistory(
    `connect:gmail:${profileId}:${account.id}:name`,
    account.name ?? "",
    (v) => updateAccount({ name: v || undefined }),
  );

  const startLogin = async (oauthClientPath: string) => {
    setBusy(true);
    setError(null);
    try {
      await invoke("gmail_oauth_login", { reference, oauthClientPath });
      updateAccount({ enabled: true });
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
      updateAccount({ enabled: false });
      await refresh();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const cliMissing = status !== null && !status.cli;
  const connected = status?.connected ?? false;
  const email = status?.email || account.email;
  const message = error ?? (connected ? null : (status?.error ?? null));
  const cliStatus =
    checking && status === null
      ? t("connect.gmail.checking")
      : status?.cli
        ? status.version
          ? t("connect.gmail.cliFound", { version: status.version })
          : t("connect.gmail.cliReady")
        : t("connect.gmail.cliMissing");

  const duplicateEmail =
    email !== undefined &&
    accounts.some(
      (a) =>
        a.id !== account.id &&
        a.email?.trim().toLowerCase() === email.trim().toLowerCase(),
    );

  return (
    <div className="flex flex-col gap-5" data-slot="aui_gmail-edit-section">
      <FieldSet className="gap-3" data-slot="aui_gmail-account-fieldset">
        <FieldLegend className="mb-0 flex w-full items-center gap-2.5">
          <GmailIcon className="size-4 shrink-0" />
          <InputGroup
            className="h-8 w-64 max-w-full"
            data-slot="aui_gmail-name-group"
          >
            <InputGroupAddon align="inline-start" className="py-0 pr-1 pl-2.5">
              <InputGroupText className="text-xs">
                {t("connect.name")}
              </InputGroupText>
            </InputGroupAddon>
            <InputGroupInput
              id={`aui-gmail-name-${account.id}`}
              aria-label={t("connect.name")}
              value={account.name ?? ""}
              {...nameHistory}
              placeholder={t("connect.gmail.namePlaceholder")}
              className="text-sm font-medium"
              spellCheck={false}
              data-slot="aui_gmail-edit-name"
            />
          </InputGroup>
        </FieldLegend>
        <FieldGroup className="gap-3">
          <Field orientation="horizontal">
            <FieldTitle>{t("connect.gmail.account")}</FieldTitle>
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  title={email}
                  className="text-muted-foreground truncate text-sm"
                >
                  {connected && email
                    ? t("connect.connectedAs", { account: email })
                    : (email ?? t("connect.notConnected"))}
                </span>
                {connected && <ReadOnlyPill />}
              </div>
              {hasSecret && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  className="hover:text-destructive"
                  onClick={() => setConfirmDisconnect(true)}
                  data-slot="aui_gmail-edit-disconnect"
                >
                  {t("connect.gmail.disconnect")}
                </Button>
              )}
            </div>
          </Field>

          <Field orientation="horizontal">
            <FieldTitle>
              {busy
                ? t("connect.gmail.connecting")
                : t("preferences.section.credentials")}
            </FieldTitle>
            {busy ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  void invoke("gmail_oauth_cancel", { reference }).catch(
                    () => {},
                  );
                }}
                data-slot="aui_gmail-edit-cancel"
              >
                {t("action.cancel")}
              </Button>
            ) : (
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={checking || cliMissing}
                  onClick={() => openExternal(PERSONAL_OAUTH_SETUP_URL)}
                  data-slot="aui_gmail-create-oauth"
                >
                  {t("connect.gmail.createOAuth")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={checking || cliMissing}
                  onClick={() => void handleChooseOAuth()}
                  data-slot="aui_connect-gmail-oauth"
                >
                  {t("connect.gmail.chooseOAuth")}
                </Button>
                <GiftCredentialMenu
                  source={{
                    kind: "gmail",
                    sourceProfileId: profileId,
                    accountId: account.id,
                  }}
                  refreshKey={hasSecret}
                  dataSlot={`aui_gmail-gift-token-${account.id}`}
                  onError={setError}
                />
              </div>
            )}
          </Field>

          <CliStatusRow
            label={t("connect.gmail.cli")}
            status={cliStatus}
            missing={cliMissing}
            installLabel={t("connect.gmail.install")}
            installUrl={GWSCLI_URL}
          />

          {duplicateEmail && (
            <p className="text-muted-foreground text-xs">
              {t("connect.gmail.alreadyBound")}
            </p>
          )}
          {message && <p className="text-destructive text-xs">{message}</p>}
        </FieldGroup>
      </FieldSet>

      <DisconnectConfirmDialog
        open={confirmDisconnect}
        onOpenChange={setConfirmDisconnect}
        title={t("connect.gmail.disconnectTitle")}
        description={t("connect.gmail.disconnectDescription")}
        confirmLabel={t("connect.gmail.disconnect")}
        onConfirm={() => void handleDisconnect()}
      />
    </div>
  );
}
