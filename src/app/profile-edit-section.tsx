/** Preferences → Profile Edit: one Profile's name and avatar, opened from a
 *  Profile row's Edit action. Rename and avatar changes write by profile.id,
 *  independent of the window's target Profile. */

import { useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Field, FieldGroup } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { AgentAvatar } from "./agent-avatar-view";
import { AvatarEditor } from "./avatar-editor";
import { errorMessage } from "./error-message";
import { isImeComposing } from "./ime";
import { PreferencesSection } from "./preferences-section";
import {
  listProfiles,
  renameProfile,
  setProfileAvatar,
  subscribeUserData,
} from "./user-data";

export function ProfileEditSection({
  selectedId,
}: {
  selectedId: string | null;
}) {
  const { t } = useTranslation();
  const profiles = useSyncExternalStore(subscribeUserData, listProfiles);
  const profile = profiles.find((p) => p.id === selectedId) ?? profiles[0];
  const [nameDraftState, setNameDraftState] = useState<{
    id: string;
    value: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  if (!profile) return null;

  const nameDraft =
    nameDraftState?.id === profile.id ? nameDraftState.value : profile.name;

  const run = async (task: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await task();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const commitRename = () => {
    const trimmed = nameDraft.trim();
    if (!trimmed) {
      setNameDraftState(null);
      return;
    }
    if (trimmed !== profile.name) {
      void run(async () => {
        await renameProfile(profile.id, trimmed);
        setNameDraftState(null);
      });
    } else {
      setNameDraftState(null);
    }
  };

  return (
    <PreferencesSection title={t("preferences.section.profile")} card>
      <FieldGroup className="gap-3">
        <Field orientation="horizontal" className="items-center gap-3">
          <AgentAvatar
            avatar={profile.avatar}
            name={profile.name}
            className="size-8 text-sm"
            dataSlot="aui_profile-avatar"
          />
          <Input
            aria-label={t("profile.name")}
            placeholder={t("profile.name")}
            value={nameDraft}
            disabled={busy}
            onChange={(e) =>
              setNameDraftState({ id: profile.id, value: e.target.value })
            }
            onKeyDown={(e) => {
              if (e.key === "Enter" && !isImeComposing(e)) {
                e.preventDefault();
                commitRename();
              }
              if (e.key === "Escape") setNameDraftState(null);
            }}
            onBlur={commitRename}
            data-slot="aui_profile-name"
          />
        </Field>
        <AvatarEditor
          entityKey={profile.id}
          avatar={profile.avatar}
          onChange={(avatar) =>
            void run(() => setProfileAvatar(profile.id, avatar))
          }
          dataSlotPrefix="aui_profile-avatar"
        />
        {error && (
          <p role="alert" className="text-destructive text-xs">
            {error}
          </p>
        )}
      </FieldGroup>
    </PreferencesSection>
  );
}
