"use client";
// shadcn/ui Select (Radix), styled with this app's tokens.
import { Select as S } from "radix-ui";
import type { ComponentProps } from "react";

export const Select = S.Root;
export const SelectValue = S.Value;

export function SelectTrigger({ className = "", children, ...props }: ComponentProps<typeof S.Trigger>) {
  return (
    <S.Trigger
      className={`field flex items-center justify-between gap-2 text-left data-[placeholder]:text-muted ${className}`}
      {...props}
    >
      <span className="truncate">{children}</span>
      <S.Icon asChild>
        <Chevron />
      </S.Icon>
    </S.Trigger>
  );
}

export function SelectContent({ className = "", children, ...props }: ComponentProps<typeof S.Content>) {
  return (
    <S.Portal>
      <S.Content
        position="popper"
        sideOffset={4}
        className={`z-50 max-h-(--radix-select-content-available-height) min-w-(--radix-select-trigger-width) overflow-hidden rounded-md border border-rule bg-sheet text-sm text-ink shadow-lg ${className}`}
        {...props}
      >
        <S.Viewport className="p-1">{children}</S.Viewport>
      </S.Content>
    </S.Portal>
  );
}

export function SelectItem({ className = "", children, ...props }: ComponentProps<typeof S.Item>) {
  return (
    <S.Item
      className={`relative flex cursor-default items-center rounded-sm py-1.5 pr-8 pl-2 outline-none select-none data-[disabled]:opacity-50 data-[highlighted]:bg-paper ${className}`}
      {...props}
    >
      <S.ItemText>{children}</S.ItemText>
      <S.ItemIndicator className="absolute right-2">
        <Check />
      </S.ItemIndicator>
    </S.Item>
  );
}

export const Chevron = () => (
  <svg aria-hidden viewBox="0 0 16 16" className="size-4 shrink-0 text-muted">
    <path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" />
  </svg>
);

export const Check = () => (
  <svg aria-hidden viewBox="0 0 16 16" className="size-4">
    <path d="m3.5 8.5 3 3 6-7" fill="none" stroke="currentColor" strokeWidth="1.6" />
  </svg>
);
