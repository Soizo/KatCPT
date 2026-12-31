/** Preferences → Connect → Mail: himalaya with an app password or JMAP token. */

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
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
import { GiftCredentialRow } from "./gift-credential-row";
import { ChoicePicker } from "./choice-picker";
import {
  currentProfileId,
  mailConnectRef,
  readPrefs,
  removeMailConnectPassword,
  setMailConnectPassword,
  subscribeUserData,
  writePrefs,
} from "./user-data";
import type { Prefs } from "./user-data-schema";
import { DisconnectConfirmDialog, ReadOnlyPill } from "./connect-shared";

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

function MailConnectForm({
  initial,
  busy,
  disabled,
  onConnect,
  onEdit,
}: {
  initial: Prefs["connect"]["mail"];
  busy: boolean;
  disabled: boolean;
  onConnect: (connection: MailPayload, password: string) => Promise<boolean>;
  onEdit: () => void;
}) {
  const { t } = useTranslation();
  const [backend, setBackend] = useState<"imap" | "jmap">(initial.backend);
  const [server, setServer] = useState(initial.server);
  const [username, setUsername] = useState(initial.username);
  const [password, setPassword] = useState("");
  const passwordHistory = useFieldHistory(
    "connect:mail:password",
    password,
    (value) => {
      setPassword(value);
      onEdit();
    },
  );

  const handleSubmit = async () => {
    const cleanPassword = password.replace(/[\r\n]+$/g, "");
    const connection: MailPayload = {
      backend,
      server: server.trim(),
      username: username.trim(),
    };
    if (!connection.server || !connection.username || !cleanPassword) return;
    if (await onConnect(connection, cleanPassword)) setPassword("");
  };

  return (
    <>
      <Field orientation="horizontal" className="justify-between">
        <FieldLabel htmlFor="aui-connect-mail-backend">
          {t("connect.mail.backend")}
        </FieldLabel>
        <ChoicePicker
          id="aui-connect-mail-backend"
          value={backend}
          items={[
            { value: "imap", label: t("connect.mail.backendImap") },
            { value: "jmap", label: t("connect.mail.backendJmap") },
          ]}
          onValueChange={(value) => {
            setBackend(value === "jmap" ? "jmap" : "imap");
            onEdit();
          }}
          dataSlot="aui_connect-mail-backend"
        />
      </Field>
      <Field orientation="horizontal">
        <FieldLabel htmlFor="aui-connect-mail-server">
          {t("connect.mail.server")}
        </FieldLabel>
        <Input
          id="aui-connect-mail-server"
          value={server}
          onChange={(event) => {
            setServer(event.target.value);
            onEdit();
          }}
          placeholder={
            backend === "jmap"
              ? t("connect.mail.serverPlaceholderJmap")
              : t("connect.mail.serverPlaceholderImap")
          }
          autoComplete="off"
          spellCheck={false}
          disabled={busy}
          className="max-w-sm"
          data-slot="aui_connect-mail-server"
        />
      </Field>
      <Field orientation="horizontal">
        <FieldLabel htmlFor="aui-connect-mail-username">
          {t("connect.mail.username")}
        </FieldLabel>
        <Input
          id="aui-connect-mail-username"
          value={username}
          onChange={(event) => {
            setUsername(event.target.value);
            onEdit();
          }}
          placeholder={t("connect.mail.usernamePlaceholder")}
          autoComplete="off"
          spellCheck={false}
          disabled={busy}
          className="max-w-sm"
          data-slot="aui_connect-mail-username"
        />
      </Field>
      <Field orientation="horizontal">
        <FieldLabel htmlFor="aui-connect-mail-password">
          {t("connect.mail.password")}
        </FieldLabel>
        <Input
          id="aui-connect-mail-password"
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={password}
          {...passwordHistory}
          placeholder={t("connect.mail.passwordPlaceholder")}
          disabled={disabled || busy}
          className="max-w-sm"
          data-slot="aui_connect-mail-password"
        />
      </Field>
      <div className="flex justify-end">
        <Button
          size="sm"
          disabled={
            busy ||
            disabled ||
            !server.trim() ||
            !username.trim() ||
            !password.trim()
          }
          onClick={() => void handleSubmit()}
        >
          {busy ? t("connect.mail.connecting") : t("connect.mail.connect")}
        </Button>
      </div>
    </>
  );
}

export function MailConnectFieldset() {
  const { t } = useTranslation();
  const prefs = useSyncExternalStore(subscribeUserData, readPrefs);
  const saved = prefs.connect.mail;
  const reference = mailConnectRef();

  const savedConnection = useMemo<MailPayload | null>(
    () =>
      saved.server.trim() && saved.username.trim()
        ? {
            backend: saved.backend,
            server: saved.server,
            username: saved.username,
          }
        : null,
    [saved.backend, saved.server, saved.username],
  );

  const [status, setStatus] = useState<MailStatus | null>(null);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  const refresh = useCallback(
    async (override?: MailPayload | null) => {
      try {
        setStatus(
          await invoke<MailStatus>("mail_cli_status", {
            reference,
            connection: override === undefined ? savedConnection : override,
          }),
        );
      } catch (cause) {
        setError(errorMessage(cause));
      } finally {
        setChecking(false);
      }
    },
    [reference, savedConnection],
  );

  useEffect(() => {
    let active = true;
    invoke<MailStatus>("mail_cli_status", {
      reference,
      connection: savedConnection,
    })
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
  }, [reference, savedConnection]);

  useEffect(() => {
    if (!status || status.connected === prefs.connect.mail.enabled) return;
    const current = readPrefs();
    writePrefs({
      ...current,
      connect: {
        ...current.connect,
        mail: { ...current.connect.mail, enabled: status.connected },
      },
    });
  }, [status, prefs.connect.mail.enabled]);

  const updateMailPrefs = (nextMail: Prefs["connect"]["mail"]) => {
    const current = readPrefs();
    writePrefs({
      ...current,
      connect: { ...current.connect, mail: nextMail },
    });
  };

  const handleConnect = async (
    connection: MailPayload,
    cleanPassword: string,
  ): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await invoke<string>("mail_cli_check", {
        connection,
        password: cleanPassword,
      });
      await setMailConnectPassword(reference, cleanPassword);
      updateMailPrefs({ enabled: true, ...connection });
      await refresh(connection);
      return true;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    setBusy(true);
    setError(null);
    try {
      await removeMailConnectPassword(reference);
      updateMailPrefs({ ...readPrefs().connect.mail, enabled: false });
      await refresh(null);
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
      ? t("connect.mail.checking")
      : status?.cli
        ? status.version
          ? t("connect.mail.cliFound", { version: status.version })
          : t("connect.mail.cliReady")
        : t("connect.mail.cliMissing");

  return (
    <FieldSet className="gap-3" data-slot="aui_mail-connect-fieldset">
      <FieldLegend className="flex items-center gap-2">
        <Mail className="size-4" />
        {t("connect.mail")}
      </FieldLegend>
      <FieldGroup className="gap-3">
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

        {status?.connected ? (
          <Field orientation="horizontal">
            <FieldTitle>{t("connect.mail.account")}</FieldTitle>
            <span className="text-muted-foreground text-sm">
              {t("connect.mail.connected", {
                account: status.username ?? saved.username,
              })}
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
                {t("connect.mail.disconnect")}
              </Button>
            </div>
          </Field>
        ) : (
          <MailConnectForm
            key={reference}
            initial={saved}
            busy={busy}
            disabled={checking || cliMissing}
            onConnect={handleConnect}
            onEdit={() => setError(null)}
          />
        )}

        <GiftCredentialRow
          source={{ kind: "mail", sourceProfileId: currentProfileId() }}
          refreshKey={status?.connected ?? false}
          dataSlot="aui_mail-gift-token"
        />
        {message && <p className="text-destructive text-sm">{message}</p>}
      </FieldGroup>

      <DisconnectConfirmDialog
        open={confirmDisconnect}
        onOpenChange={setConfirmDisconnect}
        title={t("connect.mail.disconnectTitle")}
        description={t("connect.mail.disconnectDescription")}
        confirmLabel={t("connect.mail.disconnect")}
        onConfirm={() => void handleDisconnect()}
      />
    </FieldSet>
  );
}
