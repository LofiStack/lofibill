"use client";

import { type Control, type FieldPath, type FieldValues, useController } from "react-hook-form";

import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { PasswordInput, type PasswordInputProps } from "@/components/ui/password-input";

type FormPasswordInputProps<T extends FieldValues> = Omit<
  PasswordInputProps,
  "name" | "value" | "defaultValue" | "onChange" | "onBlur" | "ref" | "children"
> & {
  control: Control<T>;
  name: FieldPath<T>;
  label: string;
  description?: string;
};

/** A react-hook-form password input (with the show/hide toggle) in a coss `Field`. */
export function FormPasswordInput<T extends FieldValues>({
  control,
  name,
  label,
  description,
  ...inputProps
}: FormPasswordInputProps<T>) {
  const { field, fieldState } = useController({ control, name });

  return (
    <Field
      dirty={fieldState.isDirty}
      invalid={fieldState.invalid}
      name={field.name}
      touched={fieldState.isTouched}
    >
      <FieldLabel>{label}</FieldLabel>
      <PasswordInput
        {...inputProps}
        onBlur={field.onBlur}
        onChange={field.onChange}
        ref={field.ref}
        value={field.value ?? ""}
      />
      {description && <FieldDescription>{description}</FieldDescription>}
      <FieldError match={fieldState.invalid}>{fieldState.error?.message}</FieldError>
    </Field>
  );
}
