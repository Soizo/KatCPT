/** Preferences → Connect → Mail: bound IMAP/JMAP mail accounts list through
 * himalaya. Each account keeps its own password under its own secret ref;
 * rows show the login/email address and server so the user can tell accounts
 * apart. A row opens Mail Edit for that account. */

import { useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { invoke } from "@tauri-apps/api/core";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Mail, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FieldTitle } from "@/components/ui/field";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Switch } from "@/components/ui/switch";
import { field } from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";
import { errorMessage } from "./error-message";
import { openExternal } from "./external-link";
import { PreferencesSection, rowActionReveal } from "./preferences-section";
import { nextAccountId } from "./connect-accounts";
import { DisconnectConfirmDialog } from "./connect-shared";
import {
  currentProfileId,
  mailAccountRefFor,
  mailConnectRefFor,
  readPrefs,
  removeMailConnectPassword,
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

const HIMALAYA_URL = "https://github.com/pimalaya/himalaya";

const accountRef = (profileId: string, account: MailAccount): string =>
  account.keyRef || mailAccountRefFor(profileId, account.id);

const connectionOf = (account: MailAccount) => ({
  backend: account.backend,
  server: account.server,
  username: account.username,
});

const writeMailAccounts = (accounts: MailAccount[]) => {
  const current = readPrefs();
  writePrefs({
    ...current,
    connect: {
      ...current.connect,
      mail: { ...current.connect.mail, accounts },
    },
  });
};

function SortableMailRow({
  account,
  status,
  checking,
  isDefault,
  onEdit,
  onRemove,
}: {
  account: MailAccount;
  status?: MailStatus;
  checking: boolean;
  isDefault: boolean;
  onEdit: (id: string) => void;
  onRemove: (account: MailAccount) => void;
}) {
  const { t } = useTranslation();
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: account.id });

  const titleText = account.username || account.name || t("connect.mail");
  const secondary =
    account.name && account.name !== titleText
      ? account.name
      : account.server || undefined;
  const statusText = !status
    ? checking
      ? t("connect.checkingStatus")
      : t("connect.notConnected")
    : status.connected
      ? t("connect.connected")
      : t("connect.notConnected");

  return (
    <Item
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      variant="outline"
      size="sm"
      className={cn(isDragging && "opacity-50")}
      data-slot="aui_mail-account"
    >
      <ItemMedia>
        <Button
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground cursor-grab"
          aria-label={t("connect.reorderAccount")}
          {...attributes}
          {...listeners}
          data-slot="aui_mail-grip"
        >
          <GripVertical />
        </Button>
      </ItemMedia>
      <ItemMedia variant="icon" className="text-muted-foreground">
        <Mail className="size-4" />
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle>
          <span className="truncate">{titleText}</span>
          {isDefault && (
            <span
              className={cn(
                field,
                "text-muted-foreground shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-normal",
              )}
            >
              {t("profile.defaultBadge")}
            </span>
          )}
        </ItemTitle>
        {secondary && (
          <ItemDescription className="line-clamp-1 text-xs">
            {secondary}
          </ItemDescription>
        )}
      </ItemContent>
      <ItemActions>
        <span
          className="text-muted-foreground shrink-0 text-xs"
          title={status?.error ?? undefined}
        >
          {statusText}
        </span>
        <Switch
          checked={account.enabled}
          onCheckedChange={(value) =>
            writeMailAccounts(
              readPrefs().connect.mail.accounts.map((a) =>
                a.id === account.id ? { ...a, enabled: value } : a,
              ),
            )
          }
          aria-label={t("connect.enabled")}
          data-slot="aui_mail-account-enabled"
        />
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("connect.editAccount")}
          className={rowActionReveal}
          onClick={() => onEdit(account.id)}
          data-slot="aui_mail-account-edit"
        >
          <Pencil />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("connect.removeAccount")}
          className={cn(rowActionReveal, "hover:text-destructive")}
          onClick={() => onRemove(account)}
          data-slot="aui_mail-account-remove"
        >
          <Trash2 />
        </Button>
      </ItemActions>
    </Item>
  );
}

export function MailConnectFieldset({
  onEdit,
}: {
  onEdit?: (accountId: string) => void;
}) {
  const { t } = useTranslation();
  const prefs = useSyncExternalStore(subscribeUserData, readPrefs);
  const profileId = useSyncExternalStore(subscribeUserData, currentProfileId);
  const accounts = prefs.connect.mail.accounts;

  const [statusByRef, setStatusByRef] = useState<Record<string, MailStatus>>(
    {},
  );
  const [cliInfo, setCliInfo] = useState<{
    cli: boolean;
    version: string | null;
  } | null>(null);
  const [probedKey, setProbedKey] = useState<string | null>(null);
  const [removing, setRemoving] = useState<MailAccount | null>(null);
  const [error, setError] = useState<string | null>(null);

  const accountsSignature = accounts
    .map(
      (a) =>
        `${accountRef(profileId, a)}|${a.backend}|${a.server}|${a.username}`,
    )
    .join("\n");
  const checkKey = `${profileId}\n${accountsSignature}`;
  const checking = probedKey !== checkKey;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  useEffect(() => {
    let active = true;
    const currentAccounts = readPrefs().connect.mail.accounts;
    const targets: {
      reference: string;
      connection: ReturnType<typeof connectionOf> | null;
    }[] =
      currentAccounts.length > 0
        ? currentAccounts.map((a) => ({
            reference: accountRef(profileId, a),
            connection:
              a.server.trim() && a.username.trim() ? connectionOf(a) : null,
          }))
        : [{ reference: mailConnectRefFor(profileId), connection: null }];
    void Promise.all(
      targets.map((target) =>
        invoke<MailStatus>("mail_cli_status", {
          reference: target.reference,
          connection: target.connection,
        })
          .then((status) => ({
            reference: target.reference,
            status,
            cause: null,
          }))
          .catch((cause: unknown) => ({
            reference: target.reference,
            status: null,
            cause: errorMessage(cause),
          })),
      ),
    ).then((results) => {
      if (!active) return;
      const nextStatus: Record<string, MailStatus> = {};
      let nextCli: { cli: boolean; version: string | null } | null = null;
      let firstError: string | null = null;
      for (const r of results) {
        if (r.status) {
          nextStatus[r.reference] = r.status;
          nextCli ??= { cli: r.status.cli, version: r.status.version };
        } else if (!firstError) {
          firstError = r.cause;
        }
      }
      setStatusByRef(nextStatus);
      setCliInfo(nextCli);
      setError(firstError);
      setProbedKey(checkKey);
    });
    return () => {
      active = false;
    };
  }, [checkKey, profileId]);

  const addAccount = () => {
    const current = readPrefs().connect.mail.accounts;
    const id = nextAccountId(current);
    writeMailAccounts([
      ...current,
      { id, enabled: false, backend: "imap", server: "", username: "" },
    ]);
    onEdit?.(id);
  };

  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const current = readPrefs().connect.mail.accounts;
    const from = current.findIndex((a) => a.id === active.id);
    const to = current.findIndex((a) => a.id === over.id);
    if (from < 0 || to < 0) return;
    writeMailAccounts(arrayMove(current, from, to));
  };

  const removeAccount = async (account: MailAccount) => {
    setError(null);
    try {
      await removeMailConnectPassword(accountRef(profileId, account));
      writeMailAccounts(
        readPrefs().connect.mail.accounts.filter((a) => a.id !== account.id),
      );
      setRemoving(null);
    } catch (cause) {
      setError(errorMessage(cause));
    }
  };

  const cliMissing = cliInfo !== null && !cliInfo.cli;
  const cliStatus =
    checking && cliInfo === null
      ? t("connect.mail.checking")
      : cliInfo?.cli
        ? cliInfo.version
          ? t("connect.mail.cliFound", { version: cliInfo.version })
          : t("connect.mail.cliReady")
        : t("connect.mail.cliMissing");

  const defaultAccountId = accounts.find(
    (a) => a.enabled && a.server.trim() && a.username.trim(),
  )?.id;

  return (
    <div className="flex flex-col gap-5" data-slot="aui_mail-connect">
      <PreferencesSection
        title={
          <span className="flex items-center gap-2">
            <Mail className="size-4" />
            {t("connect.mail")}
          </span>
        }
        action={
          <Button
            variant="ghost"
            size="xs"
            disabled={cliMissing}
            onClick={addAccount}
            data-slot="aui_mail-add"
          >
            {t("connect.addAccount")}
          </Button>
        }
      >
        <Field orientation="horizontal" className="px-1">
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

        {accounts.length === 0 ? (
          <p className="text-muted-foreground px-1 text-sm">
            {t("connect.mail.empty")}
          </p>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={onDragEnd}
          >
            <SortableContext
              items={accounts.map((a) => a.id)}
              strategy={verticalListSortingStrategy}
            >
              <ItemGroup data-slot="aui_mail-account-list">
                {accounts.map((account) => (
                  <SortableMailRow
                    key={account.id}
                    account={account}
                    status={statusByRef[accountRef(profileId, account)]}
                    checking={checking}
                    isDefault={account.id === defaultAccountId}
                    onEdit={(id) => onEdit?.(id)}
                    onRemove={setRemoving}
                  />
                ))}
              </ItemGroup>
            </SortableContext>
          </DndContext>
        )}
        {error && <p className="text-destructive text-sm">{error}</p>}
      </PreferencesSection>

      <DisconnectConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        title={t("connect.removeTitle", {
          name: removing
            ? removing.username || removing.name || removing.id
            : "",
        })}
        description={t("connect.mail.removeDescription")}
        confirmLabel={t("connect.removeAccount")}
        onConfirm={() => {
          if (removing) void removeAccount(removing);
        }}
      />
    </div>
  );
}
