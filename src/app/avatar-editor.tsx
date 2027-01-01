/** Shared avatar controls (emoji, URL, PNG/SVG upload, clear) used by Agent
 *  Edit and Profile Edit. Draft inputs are keyed by entityKey so switching the
 *  edited agent/profile resets uncommitted text; committed values go through
 *  onChange. */

import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowUpFromLine, Eraser } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { emojiToTwemojiValue } from "./agent-avatar";
import { isImeComposing } from "./ime";

export function AvatarEditor({
  entityKey,
  avatar,
  onChange,
  dataSlotPrefix,
}: {
  entityKey: string;
  avatar?: string | undefined;
  onChange: (avatar: string | undefined) => void;
  /** e.g. "aui_agent-avatar" or "aui_profile-avatar". */
  dataSlotPrefix: string;
}) {
  const { t } = useTranslation();
  const avatarFileRef = useRef<HTMLInputElement | null>(null);
  const [avatarError, setAvatarError] = useState(false);
  const [emojiInput, setEmojiInput] = useState<{
    id: string;
    text: string;
  } | null>(null);
  const [avatarUrlState, setAvatarUrlState] = useState<{
    id: string;
    value: string;
  } | null>(null);
  const currentExternalUrl =
    avatar && avatar.startsWith("http") && !avatar.startsWith("twemoji:")
      ? avatar
      : "";
  const avatarUrl =
    avatarUrlState?.id === entityKey
      ? avatarUrlState.value
      : currentExternalUrl;
  const commitAvatarUrl = () => {
    const trimmed = avatarUrl.trim();
    if (trimmed !== currentExternalUrl) {
      onChange(trimmed || undefined);
    }
  };
  const onAvatarFile = (file: File | undefined) => {
    if (!file) return;
    const okType =
      file.type === "image/png" ||
      file.type === "image/svg+xml" ||
      /\.(png|svg)$/i.test(file.name);
    if (!okType || file.size > 2 * 1024 * 1024) {
      setAvatarError(true);
      return;
    }
    setAvatarError(false);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") onChange(reader.result);
    };
    reader.readAsDataURL(file);
  };

  return (
    <Field className="gap-1">
      <div className="flex items-center gap-2">
        <Input
          aria-label={t("agent.avatarEmojiPlaceholder")}
          value={emojiInput?.id === entityKey ? emojiInput.text : ""}
          onChange={(e) => {
            const text = e.target.value;
            setEmojiInput({ id: entityKey, text });
            const value = emojiToTwemojiValue(text);
            if (value) {
              setAvatarError(false);
              onChange(value);
            }
          }}
          placeholder={t("agent.avatarEmojiPlaceholder")}
          className="w-24 shrink-0"
          data-slot={`${dataSlotPrefix}-emoji`}
        />
        <Input
          aria-label={t("agent.avatarUrlPlaceholder")}
          value={avatarUrl}
          onChange={(e) =>
            setAvatarUrlState({ id: entityKey, value: e.target.value })
          }
          onKeyDown={(e) => {
            if (e.key === "Enter" && !isImeComposing(e)) commitAvatarUrl();
            if (e.key === "Escape") {
              setAvatarUrlState({
                id: entityKey,
                value: currentExternalUrl,
              });
            }
          }}
          onBlur={commitAvatarUrl}
          placeholder={t("agent.avatarUrlPlaceholder")}
          className="min-w-0 flex-1"
          data-slot={`${dataSlotPrefix}-url`}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          title={t("agent.avatarUpload")}
          aria-label={t("agent.avatarUpload")}
          onClick={() => avatarFileRef.current?.click()}
          data-slot={`${dataSlotPrefix}-upload`}
        >
          <ArrowUpFromLine />
        </Button>
        {avatar && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            title={t("agent.avatarClear")}
            aria-label={t("agent.avatarClear")}
            onClick={() => {
              setEmojiInput({ id: entityKey, text: "" });
              onChange(undefined);
            }}
            data-slot={`${dataSlotPrefix}-clear`}
          >
            <Eraser />
          </Button>
        )}
      </div>
      <input
        ref={avatarFileRef}
        type="file"
        accept="image/png,image/svg+xml,.png,.svg"
        className="hidden"
        onChange={(e) => {
          onAvatarFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      {avatarError && (
        <p role="alert" className="text-destructive text-xs">
          {t("agent.avatarTooLarge")}
        </p>
      )}
    </Field>
  );
}
