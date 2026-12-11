"use client";

import { Button } from "@/components/ui/button";

/** Active or Archived, for lists that hide archived rows by default. */
export function StatusFilter<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (value: T) => void;
  options: readonly T[];
  label: string;
}) {
  return (
    <div aria-label={label} className="flex gap-1" role="group">
      {options.map((option) => (
        <Button
          aria-pressed={value === option}
          key={option}
          onClick={() => onChange(option)}
          size="sm"
          type="button"
          variant={value === option ? "secondary" : "ghost"}
        >
          {option}
        </Button>
      ))}
    </div>
  );
}
