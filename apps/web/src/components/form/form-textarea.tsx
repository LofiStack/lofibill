"use client";

import { type Control, type FieldPath, type FieldValues, useController } from "react-hook-form";

import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Textarea, type TextareaProps } from "@/components/ui/textarea";

type FormTextareaProps<T extends FieldValues> = Omit<
  TextareaProps,
  "name" | "value" | "defaultValue" | "onChange" | "onBlur" | "ref" | "children"
> & {
  control: Control<T>;
  name: FieldPath<T>;
  label: string;
  description?: string;
};

/** A react-hook-form textarea in a coss `Field`. See `FormInput`. */
export function FormTextarea<T extends FieldValues>({
  control,
  name,
  label,
  description,
  ...textareaProps
}: FormTextareaProps<T>) {
  const { field, fieldState } = useController({ control, name });

  return (
    <Field
      dirty={fieldState.isDirty}
      invalid={fieldState.invalid}
      name={field.name}
      touched={fieldState.isTouched}
    >
      <FieldLabel>{label}</FieldLabel>
      <Textarea
        {...textareaProps}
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
