"use client";
// shadcn/ui Combobox (Popover + Command): a select you can type to search, for long lists.
import { Command } from "cmdk";
import { Popover } from "radix-ui";
import { useState } from "react";
import { Check, Chevron } from "./select";

export type ComboItem = { value: string; label: string; hint?: string };

export function Combobox({
  value,
  onChange,
  groups,
  clearLabel,
  searchPlaceholder = "Tìm theo tên hoặc file…",
  className = "",
  ...aria
}: {
  value: string;
  onChange: (value: string) => void;
  groups: { heading?: string; items: ComboItem[] }[];
  /** Adds a first option that sets the value to "". */
  clearLabel?: string;
  searchPlaceholder?: string;
  className?: string;
  "aria-labelledby"?: string;
}) {
  const [open, setOpen] = useState(false);
  const current = groups.flatMap((g) => g.items).find((i) => i.value === value);
  const pick = (v: string) => (onChange(v), setOpen(false));
  const row =
    "flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 outline-none data-[selected=true]:bg-paper";
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        role="combobox"
        aria-expanded={open}
        className={`field flex items-center justify-between gap-2 text-left ${className}`}
        {...aria}
      >
        <span className="truncate font-mono">
          {current ? <Label item={current} /> : <span className="text-muted">{clearLabel ?? "Chọn"}</span>}
        </span>
        <Chevron />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          className="z-50 w-(--radix-popover-trigger-width) min-w-72 rounded-md border border-rule bg-sheet text-sm text-ink shadow-lg"
        >
          <Command filter={rank}>
            <Command.Input
              autoFocus
              placeholder={searchPlaceholder}
              className="h-9 w-full border-b border-rule bg-transparent px-3 outline-none placeholder:text-muted/70"
            />
            <Command.List className="max-h-72 overflow-y-auto p-1">
              <Command.Empty className="px-2 py-3 text-muted">Không tìm thấy.</Command.Empty>
              {clearLabel && (
                <Command.Item value="__clear" keywords={[clearLabel]} onSelect={() => pick("")} className={row}>
                  <span className="flex-1 text-muted">{clearLabel}</span>
                  {value === "" && <Check />}
                </Command.Item>
              )}
              {groups.map(
                (g, i) =>
                  g.items.length > 0 && (
                    <Command.Group
                      key={g.heading ?? i}
                      heading={g.heading}
                      className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:text-muted"
                    >
                      {g.items.map((it) => (
                        <Command.Item
                          key={it.value}
                          value={it.value}
                          keywords={[it.label, it.hint ?? ""]}
                          onSelect={() => pick(it.value)}
                          className={row}
                        >
                          <span className="min-w-0 flex-1 truncate font-mono">
                            <Label item={it} />
                          </span>
                          {it.value === value && <Check />}
                        </Command.Item>
                      ))}
                    </Command.Group>
                  ),
              )}
            </Command.List>
          </Command>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

const Label = ({ item }: { item: ComboItem }) => (
  <>
    {item.label}
    {item.hint && <span className="text-muted"> | {item.hint}</span>}
  </>
);

/** Name matches first (prefix, then anywhere), file path last: typing "cli" should not rank every file under apps/cli first. */
function rank(_value: string, search: string, keywords: string[] = []) {
  const q = search.toLowerCase();
  const [label = "", hint = ""] = keywords.map((k) => k.toLowerCase());
  return label.startsWith(q) ? 1 : label.includes(q) ? 0.8 : hint.includes(q) ? 0.4 : 0;
}
