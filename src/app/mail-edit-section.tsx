/** Preferences → Mail Edit: one bound IMAP/JMAP account's label, server,
 * username, app password/token, connection test, Disconnect and Copy to
 * Profile menu. Opened from a row on Preferences → Connect → Mail. */

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { invoke } from "@tauri-apps/api/core";
import { Mail } from "lucide-react";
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
import { ChoicePicker } from "./choice-picker";
import { DisconnectConfirmDialog, ReadOnlyPill } from "./connect-shared";
import {
  currentProfileId,
  hasProviderKey,
  mailAccountRefFor,
  readPrefs,
  removeMailConnectPassword,
  setMailConnectPassword,
  subscribeUserData,
  writePrefs,
  type MailAccount,
} from "./user-data";

type MailStatus = {
  cli: boolean;
  path: string | null;
  version: string | null;
  connected: boolean;
  username: string | null;
  error: string | null;
};

type MailPayload = {
  backend: "imap" | "jmap";
  server: string;
  username: string;
};

const HIMALAYA_URL = "https://github.com/pimalaya/himalaya";

export function MailEditSection({
  selectedId,
  onSelect,
}: {
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation();
  const prefs = useSyncExternalStore(subscribeUserData, readPrefs);
  const profileId = useSyncExternalStore(subscribeUserData, currentProfileId);
  const accounts = prefs.connect.mail.accounts;
  const selected = accounts.find((a) => a.id === selectedId) ?? accounts[0];

  useEffect(() => {
    if (selected && selected.id !== selectedId) onSelect(selected.id);
  }, [onSelect, selected, selectedId]);

  if (!selected) {
    return (
      <p className="text-muted-foreground text-sm">{t("connect.mail.empty")}</p>
    );
  }

  return (
    <MailAccountEditor
      key={`${profileId}:${selected.id}`}
      account={selected}
      profileId={profileId}
    />
  );
}

function MailAccountEditor({
  account,
  profileId,
}: {
  account: MailAccount;
  profileId: string;
}) {
  const { t } = useTranslation();
  const reference = account.keyRef || mailAccountRefFor(profileId, account.id);

  const [backend, setBackend] = useState<"imap" | "jmap">(account.backend);
  const [server, setServer] = useState(account.server);
  const [username, setUsername] = useState(account.username);
  const [password, setPassword] = useState("");
  const [hasSecret, setHasSecret] = useState(false);

  const [status, setStatus] = useState<MailStatus | null>(null);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  const formConnection: MailPayload = {
    backend,
    server: server.trim(),
    username: username.trim(),
  };
  const connected = status?.connected === true;
  const cliMissing = status !== null && !status.cli;

  const updateAccount = useCallback(
    (patch: Partial<MailAccount>) => {
      const current = readPrefs();
      writePrefs({
        ...current,
        connect: {
          ...current.connect,
          mail: {
            ...current.connect.mail,
            accounts: current.connect.mail.accounts.map((a) =>
              a.id === account.id ? { ...a, ...patch } : a,
            ),
          },
        },
      });
    },
    [account.id],
  );

  const probeSaved = useCallback(
    async (target: MailPayload | null) => {
      setChecking(true);
      try {
        const [next, secret] = await Promise.all([
          invoke<MailStatus>("mail_cli_status", {
            reference,
            connection: target,
          }),
          hasProviderKey(reference).catch(() => false),
        ]);
        setStatus(next);
        setHasSecret(secret);
        return next;
      } catch (cause) {
        setError(errorMessage(cause));
        return null;
      } finally {
        setChecking(false);
      }
    },
    [reference],
  );

  useEffect(() => {
    let active = true;
    const initialAccount = readPrefs().connect.mail.accounts.find(
      (a) => a.id === account.id,
    );
    const target =
      initialAccount &&
      initialAccount.server.trim() &&
      initialAccount.username.trim()
        ? {
            backend: initialAccount.backend,
            server: initialAccount.server.trim(),
            username: initialAccount.username.trim(),
          }
        : null;
    Promise.all([
      invoke<MailStatus>("mail_cli_status", {
        reference,
        connection: target,
      }),
      hasProviderKey(reference).catch(() => false),
    ])
      .then(([next, secret]) => {
        if (!active) return;
        setStatus(next);
        setHasSecret(secret);
        setChecking(false);
      })
      .catch((cause) => {
        if (!active) return;
        setError(errorMessage(cause));
        setChecking(false);
      });
    return () => {
      active = false;
    };
    // Probe once per account secret ref on mount (and after Connect/Disconnect
    // explicitly), never on every keystroke of server/username.
  }, [account.id, reference]);

  const nameHistory = useFieldHistory(
    `connect:mail:${profileId}:${account.id}:name`,
    account.name ?? "",
    (value) => updateAccount({ name: value || undefined }),
  );
  const passwordHistory = useFieldHistory(
    `connect:mail:${profileId}:${account.id}:password`,
    password,
    (value) => {
      setPassword(value);
      setError(null);
    },
  );

  const handleConnect = async () => {
    const cleanPassword = password.replace(/[\r\n]+$/g, "");
    if (!formConnection.server || !formConnection.username) return;
    if (!cleanPassword && !hasSecret) return;
    setBusy(true);
    setError(null);
    try {
      if (cleanPassword) {
        await invoke<string>("mail_cli_check", {
          connection: formConnection,
          password: cleanPassword,
        });
        await setMailConnectPassword(reference, cleanPassword);
      } else {
        const next = await probeSaved(formConnection);
        if (!next?.connected) {
          if (next?.error) setError(next.error);
          return;
        }
      }
      updateAccount({ ...formConnection, enabled: true });
      setPassword("");
      if (cleanPassword) await probeSaved(formConnection);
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
      await removeMailConnectPassword(reference);
      updateAccount({ enabled: false });
      setPassword("");
      await probeSaved(null);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const cliStatus =
    checking && status === null
      ? t("connect.mail.checking")
      : status?.cli
        ? status.version
          ? t("connect.mail.cliFound", { version: status.version })
          : t("connect.mail.cliReady")
        : t("connect.mail.cliMissing");

  const canSubmit =
    !busy &&
    !checking &&
    !cliMissing &&
    Boolean(formConnection.server && formConnection.username) &&
    Boolean(password.trim() || hasSecret);

  const statusMessage = busy
    ? t("connect.mail.connecting")
    : connected
      ? t("connect.mail.connected", {
          account: status?.username ?? username,
        })
      : checking
        ? t("connect.checkingStatus")
        : t("connect.notConnected");

  return (
    <div className="flex flex-col gap-5" data-slot="aui_mail-edit-section">
      <FieldSet className="gap-3" data-slot="aui_mail-account-fieldset">
        <FieldLegend className="flex items-center gap-2">
          <Mail className="size-4" />
          {account.name || username || t("connect.mail")}
        </FieldLegend>
        <FieldGroup className="gap-3">
          <Field orientation="horizontal">
            <FieldLabel htmlFor={`aui-mail-name-${account.id}`}>
              {t("connect.name")}
            </FieldLabel>
            <Input
              id={`aui-mail-name-${account.id}`}
              value={account.name ?? ""}
              {...nameHistory}
              placeholder={username || t("connect.mail.namePlaceholder")}
              className="w-full max-w-md"
              spellCheck={false}
              data-slot="aui_mail-edit-name"
            />
          </Field>

          <Field orientation="horizontal" className="justify-between">
            <FieldLabel htmlFor={`aui-mail-backend-${account.id}`}>
              {t("connect.mail.backend")}
            </FieldLabel>
            <ChoicePicker
              id={`aui-mail-backend-${account.id}`}
              label={t("connect.mail.backend")}
              value={backend}
              items={[
                { value: "imap", label: t("connect.mail.backendImap") },
                { value: "jmap", label: t("connect.mail.backendJmap") },
              ]}
              onValueChange={(value) => {
                setBackend(value === "jmap" ? "jmap" : "imap");
                setError(null);
              }}
              dataSlot="aui_connect-mail-backend"
            />
          </Field>

          <Field orientation="horizontal">
            <FieldLabel htmlFor={`aui-mail-server-${account.id}`}>
              {t("connect.mail.server")}
            </FieldLabel>
            <Input
              id={`aui-mail-server-${account.id}`}
              value={server}
              onChange={(event) => {
                setServer(event.target.value);
                setError(null);
              }}
              placeholder={
                backend === "jmap"
                  ? t("connect.mail.serverPlaceholderJmap")
                  : t("connect.mail.serverPlaceholderImap")
              }
              autoComplete="off"
              spellCheck={false}
              disabled={busy}
              className="w-full max-w-md"
              data-slot="aui_connect-mail-server"
            />
          </Field>

          <Field orientation="horizontal">
            <FieldLabel htmlFor={`aui-mail-username-${account.id}`}>
              {t("connect.mail.username")}
            </FieldLabel>
            <Input
              id={`aui-mail-username-${account.id}`}
              value={username}
              onChange={(event) => {
                setUsername(event.target.value);
                setError(null);
              }}
              placeholder={t("connect.mail.usernamePlaceholder")}
              autoComplete="off"
              spellCheck={false}
              disabled={busy}
              className="w-full max-w-md"
              data-slot="aui_connect-mail-username"
            />
          </Field>

          <Field orientation="horizontal">
            <FieldLabel htmlFor={`aui-mail-password-${account.id}`}>
              {t("connect.mail.password")}
            </FieldLabel>
            <Input
              id={`aui-mail-password-${account.id}`}
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={password}
              {...passwordHistory}
              placeholder={
                hasSecret
                  ? t("connect.mail.passwordSavedPlaceholder")
                  : t("connect.mail.passwordPlaceholder")
              }
              disabled={busy}
              className="w-full max-w-md"
              data-slot="aui_connect-mail-password"
            />
          </Field>

          <Field orientation="horizontal">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span
                className="text-muted-foreground truncate text-sm"
                title={!connected && status?.error ? status.error : undefined}
              >
                {statusMessage}
              </span>
              {connected && <ReadOnlyPill />}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {hasSecret && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  className="hover:text-destructive"
                  onClick={() => setConfirmDisconnect(true)}
                  data-slot="aui_mail-edit-disconnect"
                >
                  {t("connect.mail.disconnect")}
                </Button>
              )}
              <Button
                size="sm"
                disabled={!canSubmit}
                onClick={() => void handleConnect()}
                data-slot="aui_mail-edit-connect"
              >
                {busy
                  ? t("connect.mail.connecting")
                  : connected
                    ? t("connect.reconnect")
                    : t("connect.mail.connect")}
              </Button>
              <GiftCredentialMenu
                source={{
                  kind: "mail",
                  sourceProfileId: profileId,
                  accountId: account.id,
                }}
                refreshKey={hasSecret}
                dataSlot={`aui_mail-gift-token-${account.id}`}
                onError={setError}
              />
            </div>
          </Field>

          <Field orientation="horizontal">
            <FieldTitle>{t("connect.mail.cli")}</FieldTitle>
            <span className="text-muted-foreground text-sm">{cliStatus}</span>
            {cliMissing && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => openExternal(HIMALAYA_URL)}
              >
                {t("connect.mail.install")}
              </Button>
            )}
          </Field>

          {error && <p className="text-destructive text-sm">{error}</p>}
        </FieldGroup>
      </FieldSet>

      <DisconnectConfirmDialog
        open={confirmDisconnect}
        onOpenChange={setConfirmDisconnect}
        title={t("connect.mail.disconnectTitle")}
        description={t("connect.mail.disconnectDescription")}
        confirmLabel={t("connect.mail.disconnect")}
        onConfirm={() => void handleDisconnect()}
      />
    </div>
  );
}
