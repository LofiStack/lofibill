"use client";

import { type Control, type FieldPath, type FieldValues, useController } from "react-hook-form";

import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export interface FormSelectItem {
  label: string;
  value: string;
}

interface FormSelectProps<T extends FieldValues> {
  control: Control<T>;
  name: FieldPath<T>;
  label: string;
  items: FormSelectItem[];
  description?: string;
  placeholder?: string;
  disabled?: boolean;
}

/** A react-hook-form select in a coss `Field`. The form value is the item's `value` string. */
export function FormSelect<T extends FieldValues>({
  control,
  name,
  label,
  items,
  description,
  placeholder,
  disabled,
}: FormSelectProps<T>) {
  const { field, fieldState } = useController({ control, name });

  return (
    <Field
      dirty={fieldState.isDirty}
      disabled={disabled}
      invalid={fieldState.invalid}
      name={field.name}
      touched={fieldState.isTouched}
    >
      <FieldLabel>{label}</FieldLabel>
      <Select
        disabled={disabled}
        items={items}
        onValueChange={field.onChange}
        value={field.value ?? null}
      >
        <SelectTrigger onBlur={field.onBlur} ref={field.ref}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectPopup alignItemWithTrigger={false}>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
      {description && <FieldDescription>{description}</FieldDescription>}
      <FieldError match={fieldState.invalid}>{fieldState.error?.message}</FieldError>
    </Field>
  );
}
