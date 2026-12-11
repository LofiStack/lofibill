"use client";

import { type Control, type FieldPath, type FieldValues, useController } from "react-hook-form";

import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input, type InputProps } from "@/components/ui/input";

type FormInputProps<T extends FieldValues> = Omit<
  InputProps,
  "name" | "value" | "defaultValue" | "onChange" | "onBlur" | "ref" | "children"
> & {
  control: Control<T>;
  name: FieldPath<T>;
  label: string;
  description?: string;
};

/**
 * A react-hook-form text input in a coss `Field`: the form state drives the field's
 * invalid, touched and dirty flags and its error, and the ref lets the form focus the first
 * invalid field on submit.
 */
export function FormInput<T extends FieldValues>({
  control,
  name,
  label,
  description,
  ...inputProps
}: FormInputProps<T>) {
  const { field, fieldState } = useController({ control, name });

  return (
    <Field
      dirty={fieldState.isDirty}
      invalid={fieldState.invalid}
      name={field.name}
      touched={fieldState.isTouched}
    >
      <FieldLabel>{label}</FieldLabel>
      <Input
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
