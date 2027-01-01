/** Unified filter-or-add input for entity list pages (Profiles, Agents,
 *  Providers): stock InputGroup with an inline Add button. Typing only updates
 *  the value (parent filters its list); ONLY clicking Add calls onAdd. Enter
 *  never creates; Escape clears the input (clearing the filter). */

import { useTranslation } from "react-i18next";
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
