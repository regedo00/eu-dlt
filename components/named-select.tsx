"use client";

import { useLayoutEffect, useRef } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export function NamedSelect({
  name,
  id,
  value,
  defaultValue,
  onValueChange,
  options,
  emptyLabel,
  placeholder,
  disabled,
  required,
}: {
  name: string;
  id: string;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  options: { value: string; label: string }[];
  emptyLabel?: string;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
}) {
  const controlled = value !== undefined;
  const current = controlled ? value : (defaultValue ?? "");
  const selected = current === "" ? null : current;
  const inputRef = useRef<HTMLInputElement>(null);
  // The visible trigger is not a form control. Base UI's own input is easy to
  // miss on submit, so this hidden input is the value the form posts. It is
  // updated in the change event, before a later click of Approve reads the form.
  useLayoutEffect(() => {
    if (inputRef.current) inputRef.current.value = current;
  }, [current]);
  return (
    <>
      <input ref={inputRef} type="hidden" name={name} defaultValue={current} />
      <Select
        disabled={disabled}
        required={required}
        value={controlled ? selected : undefined}
        defaultValue={controlled ? undefined : selected}
        onValueChange={(next) => {
          const text = next ?? "";
          if (inputRef.current) inputRef.current.value = text;
          onValueChange?.(text);
        }}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder={placeholder ?? emptyLabel} />
        </SelectTrigger>
        <SelectContent>
          {emptyLabel ? (
            <SelectItem key="empty" value={null}>
              {emptyLabel}
            </SelectItem>
          ) : null}
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}
