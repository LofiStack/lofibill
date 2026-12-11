"use client";

import { type Control, type FieldPath, type FieldValues, useController } from "react-hook-form";

import type { FormSelectItem } from "@/components/form/form-select";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
} from "@/components/ui/combobox";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";

interface FormComboboxProps<T extends FieldValues> {
  control: Control<T>;
  name: FieldPath<T>;
  label: string;
  items: FormSelectItem[];
  description?: string;
  placeholder?: string;
  disabled?: boolean;
}

/** A react-hook-form searchable select in a coss `Field`. The form value is the item's `value`. */
export function FormCombobox<T extends FieldValues>({
  control,
  name,
  label,
  items,
  description,
  placeholder,
  disabled,
}: FormComboboxProps<T>) {
  const { field, fieldState } = useController({ control, name });
  const selected = items.find((item) => item.value === field.value) ?? null;

  return (
    <Field
      dirty={fieldState.isDirty}
      disabled={disabled}
      invalid={fieldState.invalid}
      name={field.name}
      touched={fieldState.isTouched}
    >
      <FieldLabel>{label}</FieldLabel>
      <Combobox
        disabled={disabled}
        items={items}
        onValueChange={(item) => field.onChange(item?.value ?? "")}
        value={selected}
      >
        <ComboboxInput onBlur={field.onBlur} placeholder={placeholder} ref={field.ref} />
        <ComboboxPopup>
          <ComboboxEmpty>No results found.</ComboboxEmpty>
          <ComboboxList>
            {(item: FormSelectItem) => (
              <ComboboxItem key={item.value} value={item}>
                {item.label}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxPopup>
      </Combobox>
      {description && <FieldDescription>{description}</FieldDescription>}
      <FieldError match={fieldState.invalid}>{fieldState.error?.message}</FieldError>
    </Field>
  );
}
