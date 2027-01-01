/** Unified filter-or-add input for entity list pages (Profiles, Agents,
 *  Providers): stock InputGroup with an inline Add button. Typing only updates
 *  the value (parent filters its list); ONLY clicking Add calls onAdd. Enter
 *  never creates; Escape clears the input (clearing the filter). */

import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";

export function FilterAddInput({
  value,
  onChange,
  onAdd,
  placeholder,
  disabled = false,
  inputSlot,
  addSlot,
}: {
  value: string;
  onChange: (value: string) => void;
  onAdd: () => void;
  placeholder: string;
  disabled?: boolean;
  inputSlot: string;
  addSlot: string;
}) {
  const { t } = useTranslation();
  return (
    <InputGroup className="w-full max-w-md">
      <InputGroupInput
        value={value}
        placeholder={placeholder}
        aria-label={placeholder}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") onChange("");
        }}
        data-slot={inputSlot}
      />
      <InputGroupAddon align="inline-end">
        <InputGroupButton
          size="sm"
          onClick={onAdd}
          disabled={!value.trim() || disabled}
          data-slot={addSlot}
        >
          {t("action.add")}
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  );
}

/** Empty-filter affordance: instead of a dead-end "No matches", offer a
 *  clickable stock ghost button that creates from the typed text via the same
 *  onAdd path (or a short prompt to type a name when the query is blank). */
export function FilterAddHint({
  query,
  onAdd,
  disabled = false,
}: {
  query: string;
  onAdd: () => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const trimmed = query.trim();
  if (!trimmed) {
    return (
      <p
        className="text-muted-foreground text-sm"
        data-slot="aui_filter-add-hint"
      >
        {t("filter.typeNameHint")}
      </p>
    );
  }
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="self-start"
      disabled={disabled}
      onClick={onAdd}
      data-slot="aui_filter-add-hint"
    >
      {t("filter.clickToAdd", { name: trimmed })}
    </Button>
  );
}
