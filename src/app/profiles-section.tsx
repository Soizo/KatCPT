/** Settings → Profiles: create, rename and delete independent Profiles,
 * and manage Trash (Restore brings folders and keyRefs back; permanent
 * delete cleans remaining keys). */

import { useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Pencil, Trash2 } from "lucide-react";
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
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item";
import { errorMessage } from "./error-message";
import { isImeComposing } from "./ime";
import { PreferencesSection } from "./preferences-section";
import {
  createProfile,
  deleteProfile,
  deleteTrashedProfileForever,
  ensureSessionIndex,
  listProfiles,
  readProfileSessions,
  readProfileTrash,
  readUserData,
  renameProfile,
  restoreProfileFromTrash,
  setDefaultProfileId,
  subscribeUserData,
  type Profile,
} from "./user-data";

export function ProfilesSection() {
  const { t } = useTranslation();
  const profiles = useSyncExternalStore(subscribeUserData, listProfiles);
  const trash = useSyncExternalStore(subscribeUserData, readProfileTrash);
  const defaultId = useSyncExternalStore(
    subscribeUserData,
    () => readUserData().activeProfileId,
  );
  const [indexReady, setIndexReady] = useState(false);
  const [newName, setNewName] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [removing, setRemoving] = useState<{
    profile: Profile;
    sessionCount: number;
  } | null>(null);
  const [deleteKeys, setDeleteKeys] = useState(false);
  const [purgingId, setPurgingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    let active = true;
    void ensureSessionIndex()
      .catch(() => {})
      .finally(() => {
        if (active) setIndexReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const sessionCountOf = (profile: Profile) =>
    indexReady
      ? profile.agents.reduce(
          (sum, agent) =>
            sum + readProfileSessions(profile.id, agent.id).length,
          0,
        )
      : 0;

  const run = async (task: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await task();
      return true;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = () =>
    void run(async () => {
      await createProfile(newName);
      setNewName("");
    });

  const commitRename = (id: string) =>
    void run(async () => {
      await renameProfile(id, renameDraft);
      setRenamingId(null);
    });

  const makeDefault = (id: string) =>
    void run(async () => {
      if (!(await setDefaultProfileId(id)))
        throw new Error(t("profile.defaultSaveFailed"));
    });

  const askRemove = (profile: Profile) => {
    setError(undefined);
    setDeleteKeys(false);
    setRemoving({ profile, sessionCount: sessionCountOf(profile) });
  };

  const confirmRemove = async () => {
    if (!removing || busy) return;
    const ok = await run(async () => {
      await deleteProfile(removing.profile.id, { deleteKeys });
    });
    if (ok) setRemoving(null);
  };

  const confirmPurge = async (id: string) => {
    const ok = await run(async () => {
      await deleteTrashedProfileForever(id);
    });
    if (ok) setPurgingId(null);
  };

  const purgingEntry = trash.find((item) => item.profile.id === purgingId);

  return (
    <div className="flex flex-col gap-5" data-slot="aui_profiles-section">
      <PreferencesSection title={t("preferences.item.profiles")}>
        <div>
          <InputGroup className="w-full max-w-md">
            <InputGroupInput
              value={newName}
              placeholder={t("profile.namePlaceholder")}
              aria-label={t("profile.namePlaceholder")}
              onChange={(event) => setNewName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !isImeComposing(event)) add();
              }}
              data-slot="aui_profile-new-name"
            />
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                size="sm"
                onClick={() => void add()}
                disabled={!newName.trim() || busy}
                data-slot="aui_profile-create"
              >
                {t("profile.add")}
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
        </div>
        <ItemGroup>
          {profiles.map((profile) => (
            <Item
              key={profile.id}
              variant="outline"
              size="sm"
              data-slot={`aui_profile-row-${profile.id}`}
            >
              <ItemContent className="min-w-0">
                {renamingId === profile.id ? (
                  <div className="flex items-center gap-2">
                    <Input
                      autoFocus
                      value={renameDraft}
                      aria-label={t("profile.renameTitle")}
                      onChange={(event) => setRenameDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !isImeComposing(event))
                          commitRename(profile.id);
                        if (event.key === "Escape") setRenamingId(null);
                      }}
                    />
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={!renameDraft.trim() || busy}
                      onClick={() => commitRename(profile.id)}
                    >
                      {t("action.save")}
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => setRenamingId(null)}
                    >
                      {t("action.cancel")}
                    </Button>
                  </div>
                ) : (
                  <ItemTitle className="flex items-center gap-2">
                    <span className="truncate">{profile.name}</span>
                    {profile.id === defaultId && (
                      <span className="text-muted-foreground text-xs font-normal">
                        {t("profile.defaultBadge")}
                      </span>
                    )}
                  </ItemTitle>
                )}
              </ItemContent>
              {renamingId !== profile.id && (
                <ItemActions>
                  {profile.id !== defaultId && (
                    <Button
                      variant="ghost"
                      size="xs"
                      disabled={busy}
                      onClick={() => makeDefault(profile.id)}
                      data-slot={`aui_profile-set-default-${profile.id}`}
                    >
                      {t("profile.setDefault")}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("profile.renameTitle")}
                    onClick={() => {
                      setRenamingId(profile.id);
                      setRenameDraft(profile.name);
                    }}
                    data-slot={`aui_profile-rename-${profile.id}`}
                  >
                    <Pencil />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="hover:text-destructive"
                    aria-label={t("action.remove")}
                    disabled={profiles.length <= 1 || busy}
                    onClick={() => askRemove(profile)}
                    data-slot={`aui_profile-delete-${profile.id}`}
                  >
                    <Trash2 />
                  </Button>
                </ItemActions>
              )}
            </Item>
          ))}
        </ItemGroup>
        {error && removing === null && purgingId === null && (
          <p role="alert" className="text-destructive text-xs">
            {error}
          </p>
        )}
      </PreferencesSection>

      {trash.length > 0 && (
        <PreferencesSection title={t("profile.trashSection")}>
          <ItemGroup>
            {trash.map((entry) => (
              <Item
                key={entry.profile.id}
                variant="outline"
                size="sm"
                data-slot={`aui_profile-trash-${entry.profile.id}`}
              >
                <ItemContent className="min-w-0">
                  <ItemTitle className="truncate">
                    {entry.profile.name}
                  </ItemTitle>
                </ItemContent>
                <ItemActions>
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={busy}
                    onClick={() =>
                      void run(() => restoreProfileFromTrash(entry.profile.id))
                    }
                    data-slot={`aui_profile-restore-${entry.profile.id}`}
                  >
                    {t("profile.restore")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="hover:text-destructive"
                    aria-label={t("action.delete")}
                    disabled={busy}
                    onClick={() => {
                      setError(undefined);
                      setPurgingId(entry.profile.id);
                    }}
                  >
                    <Trash2 />
                  </Button>
                </ItemActions>
              </Item>
            ))}
          </ItemGroup>
        </PreferencesSection>
      )}

      <AlertDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setRemoving(null);
        }}
      >
        <AlertDialogContent data-slot="aui_profile-delete-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("profile.deleteTitle", {
                name: removing?.profile.name ?? "",
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("profile.deleteDescription", {
                agents: removing?.profile.agents.length ?? 0,
                providers: removing?.profile.providers.length ?? 0,
                count: removing?.sessionCount ?? 0,
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={deleteKeys}
              onCheckedChange={(value) => setDeleteKeys(value === true)}
              data-slot="aui_profile-delete-keys-checkbox"
            />
            <span>{t("profile.deleteAlsoKeys")}</span>
          </label>
          {error && (
            <p role="alert" className="text-destructive text-xs">
              {error}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>
              {t("action.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy}
              onClick={() => void confirmRemove()}
            >
              {t("action.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={purgingId !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setPurgingId(null);
        }}
      >
        <AlertDialogContent data-slot="aui_profile-purge-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("profile.purgeTitle", {
                name: purgingEntry?.profile.name ?? "",
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("profile.purgeDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {error && (
            <p role="alert" className="text-destructive text-xs">
              {error}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>
              {t("action.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy}
              onClick={() => purgingId && void confirmPurge(purgingId)}
            >
              {t("action.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
