/** Preferences → Connect → Gmail: bound Gmail accounts list. Each account
 * keeps its own OAuth bundle under its own secret ref; rows show the real
 * Gmail address learned from Google so the user always knows which mailbox
 * is bound. A row's Edit button opens Gmail Edit for that account. */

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
import { GripVertical, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item";
import { cn } from "@/lib/utils";
import { GmailIcon } from "./gmail-icon";
import { errorMessage } from "./error-message";
import { EnabledSwitch, PreferencesSection } from "./preferences-section";
import { accountCustomLabel, nextAccountId } from "./connect-accounts";
import { CliStatusRow, DisconnectConfirmDialog } from "./connect-shared";
import {
  currentProfileId,
  gmailAccountRefFor,
  gmailConnectRefFor,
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

const accountRef = (profileId: string, account: GmailAccount): string =>
  account.keyRef || gmailAccountRefFor(profileId, account.id);

const writeGmailAccounts = (accounts: GmailAccount[]) => {
  const current = readPrefs();
  writePrefs({
    ...current,
    connect: {
      ...current.connect,
      gmail: { ...current.connect.gmail, accounts },
    },
  });
};

function SortableGmailRow({
  account,
  status,
  checking,
  onEdit,
  onRemove,
}: {
  account: GmailAccount;
  status?: GmailStatus;
  checking: boolean;
  onEdit: (id: string) => void;
  onRemove: (account: GmailAccount) => void;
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

  const titleText =
    account.email || account.name || t("connect.unnamedAccount");
  const customName = accountCustomLabel(account);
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
      data-slot="aui_gmail-account"
    >
      <Button
        variant="ghost"
        size="icon-xs"
        className="text-muted-foreground -ml-1 shrink-0 cursor-grab"
        aria-label={t("connect.reorderAccount")}
        {...attributes}
        {...listeners}
        data-slot="aui_gmail-grip"
      >
        <GripVertical />
      </Button>
      <ItemContent className="min-w-0">
        <ItemTitle>
          <span className="truncate">{titleText}</span>
        </ItemTitle>
        <ItemDescription
          className="line-clamp-1 text-xs"
          title={status?.error ?? undefined}
        >
          {customName ? `${statusText} · ${customName}` : statusText}
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        <EnabledSwitch
          label={t("connect.enabled")}
          checked={account.enabled}
          onCheckedChange={(value) =>
            writeGmailAccounts(
              readPrefs().connect.gmail.accounts.map((a) =>
                a.id === account.id ? { ...a, enabled: value } : a,
              ),
            )
          }
          dataSlot="aui_gmail-account-enabled"
        />
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("connect.editAccount")}
          className="text-muted-foreground hover:text-foreground"
          onClick={() => onEdit(account.id)}
          data-slot="aui_gmail-account-edit"
        >
          <Pencil />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("connect.removeAccount")}
          className="text-muted-foreground hover:text-destructive"
          onClick={() => onRemove(account)}
          data-slot="aui_gmail-account-remove"
        >
          <Trash2 />
        </Button>
      </ItemActions>
    </Item>
  );
}

export function GmailConnectFieldset({
  onEdit,
}: {
  onEdit?: (accountId: string) => void;
}) {
  const { t } = useTranslation();
  const prefs = useSyncExternalStore(subscribeUserData, readPrefs);
  const profileId = useSyncExternalStore(subscribeUserData, currentProfileId);
  const accounts = prefs.connect.gmail.accounts;

  const [statusByRef, setStatusByRef] = useState<Record<string, GmailStatus>>(
    {},
  );
  const [cliInfo, setCliInfo] = useState<{
    cli: boolean;
    version: string | null;
  } | null>(null);
  const [probedKey, setProbedKey] = useState<string | null>(null);
  const [removing, setRemoving] = useState<GmailAccount | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refsKey = accounts.map((a) => accountRef(profileId, a)).join("\n");
  const checkKey = `${profileId}\n${refsKey}`;
  const checking = probedKey !== checkKey;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  useEffect(() => {
    let active = true;
    const refs = refsKey ? refsKey.split("\n") : [];
    const targets = refs.length > 0 ? refs : [gmailConnectRefFor(profileId)];
    void Promise.all(
      targets.map((reference) =>
        invoke<GmailStatus>("gmail_cli_status", { reference })
          .then((status) => ({ reference, status, cause: null }))
          .catch((cause: unknown) => ({
            reference,
            status: null,
            cause: errorMessage(cause),
          })),
      ),
    ).then((results) => {
      if (!active) return;
      const nextStatus: Record<string, GmailStatus> = {};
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

      // Cache learned addresses on the matching accounts only (never touch
      // the user's `enabled` switches from a status probe).
      const current = readPrefs();
      let changed = false;
      const nextAccounts = current.connect.gmail.accounts.map((a) => {
        const st = nextStatus[accountRef(profileId, a)];
        if (st?.email && st.email !== a.email) {
          changed = true;
          return { ...a, email: st.email };
        }
        return a;
      });
      if (changed) writeGmailAccounts(nextAccounts);
    });
    return () => {
      active = false;
    };
  }, [refsKey, profileId, checkKey]);

  const addAccount = () => {
    const current = readPrefs().connect.gmail.accounts;
    const id = nextAccountId(current);
    writeGmailAccounts([...current, { id, enabled: false }]);
    onEdit?.(id);
  };

  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const current = readPrefs().connect.gmail.accounts;
    const from = current.findIndex((a) => a.id === active.id);
    const to = current.findIndex((a) => a.id === over.id);
    if (from < 0 || to < 0) return;
    writeGmailAccounts(arrayMove(current, from, to));
  };

  const removeAccount = async (account: GmailAccount) => {
    setError(null);
    try {
      await invoke("gmail_disconnect", {
        reference: accountRef(profileId, account),
      });
      writeGmailAccounts(
        readPrefs().connect.gmail.accounts.filter((a) => a.id !== account.id),
      );
      setRemoving(null);
    } catch (cause) {
      setError(errorMessage(cause));
    }
  };

  const cliMissing = cliInfo !== null && !cliInfo.cli;
  const cliStatus =
    checking && cliInfo === null
      ? t("connect.gmail.checking")
      : cliInfo?.cli
        ? cliInfo.version
          ? t("connect.gmail.cliFound", { version: cliInfo.version })
          : t("connect.gmail.cliReady")
        : t("connect.gmail.cliMissing");

  return (
    <div className="flex flex-col gap-5" data-slot="aui_gmail-connect">
      <PreferencesSection
        title={
          <span className="flex items-center gap-2">
            <GmailIcon className="size-4" />
            {t("connect.gmail")}
          </span>
        }
        action={
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={cliMissing}
            onClick={addAccount}
            data-slot="aui_gmail-add"
          >
            <Plus />
            {t("connect.addAccount")}
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          {accounts.length === 0 ? (
            <p className="text-muted-foreground px-1 text-sm">
              {t("connect.gmail.empty")}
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
                <ItemGroup data-slot="aui_gmail-account-list">
                  {accounts.map((account) => (
                    <SortableGmailRow
                      key={account.id}
                      account={account}
                      status={statusByRef[accountRef(profileId, account)]}
                      checking={checking}
                      onEdit={(id) => onEdit?.(id)}
                      onRemove={setRemoving}
                    />
                  ))}
                </ItemGroup>
              </SortableContext>
            </DndContext>
          )}
          <CliStatusRow
            status={cliStatus}
            missing={cliMissing}
            checking={checking}
            installLabel={t("connect.gmail.install")}
            installUrl={GWSCLI_URL}
          />
          {error && (
            <p role="alert" className="text-destructive text-xs">
              {error}
            </p>
          )}
        </div>
      </PreferencesSection>

      <DisconnectConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        title={t("connect.removeTitle", {
          name: removing ? removing.email || removing.name || removing.id : "",
        })}
        description={t("connect.gmail.removeDescription")}
        confirmLabel={t("connect.removeAccount")}
        onConfirm={() => {
          if (removing) void removeAccount(removing);
        }}
      />
    </div>
  );
}
