import type { ComponentProps, ReactNode } from "react";
import { Slot } from "@radix-ui/react-slot";
import * as Tips from "@radix-ui/react-tooltip";
import * as Popover from "@radix-ui/react-popover";
import * as Select from "@radix-ui/react-select";
import * as ScrollArea from "@radix-ui/react-scroll-area";
import { cva, type VariantProps } from "class-variance-authority";
import { Check, ChevronDown, Info } from "lucide-react";
import { cn } from "@/lib/utils";
const buttonStyle = cva("", {
  variants: { variant: { primary: "primary", secondary: "secondary" } },
  defaultVariants: { variant: "primary" },
});
export function Button({
  variant,
  className,
  asChild = false,
  ...props
}: ComponentProps<"button"> &
  VariantProps<typeof buttonStyle> & { asChild?: boolean }) {
  const Tag = asChild ? Slot : "button";
  return <Tag {...props} className={cn(buttonStyle({ variant }), className)} />;
}
export function Card({ className, ...props }: ComponentProps<"section">) {
  return <section {...props} className={cn("surface", className)} />;
}
export function Badge(props: ComponentProps<"em">) {
  return <em {...props} />;
}
export function Input(props: ComponentProps<"input">) {
  return <input {...props} />;
}
export function Textarea(props: ComponentProps<"textarea">) {
  return <textarea rows={2} {...props} />;
}
export function Skeleton({ className, ...props }: ComponentProps<"div">) {
  return (
    <div {...props} aria-hidden="true" className={cn("skeleton", className)} />
  );
}
export function Tooltip({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <Tips.Provider delayDuration={450}>
      <Tips.Root>
        <Tips.Trigger asChild>{children}</Tips.Trigger>
        <Tips.Portal>
          <Tips.Content className="hint-pop" sideOffset={5}>
            {label}
          </Tips.Content>
        </Tips.Portal>
      </Tips.Root>
    </Tips.Provider>
  );
}
export function FeePopover({ children }: { children: ReactNode }) {
  return (
    <Popover.Root>
      <Popover.Trigger className="fee-info" aria-label="费用说明">
        <Info size={15} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="hint-pop" sideOffset={6}>
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
export function OptionSelect({
  label,
  value,
  options,
  change,
}: {
  label: string;
  value: string;
  options: string[];
  change: (v: string) => void;
}) {
  return (
    <Select.Root value={value} onValueChange={change}>
      <Select.Trigger aria-label={label} className="option-trigger">
        <Select.Value />
        <ChevronDown size={14} />
      </Select.Trigger>
      <Select.Portal>
        <Select.Content position="popper" sideOffset={5} className="menu-pop">
          <Select.Viewport>
            {options.map((x) => (
              <Select.Item key={x} value={x} className="select-item">
                <Select.ItemText>{x}</Select.ItemText>
                <Select.ItemIndicator>
                  <Check size={14} />
                </Select.ItemIndicator>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
export function ScrollPanel({ children }: { children: ReactNode }) {
  return (
    <ScrollArea.Root className="scroll-panel">
      <ScrollArea.Viewport>{children}</ScrollArea.Viewport>
      <ScrollArea.Scrollbar orientation="vertical">
        <ScrollArea.Thumb />
      </ScrollArea.Scrollbar>
    </ScrollArea.Root>
  );
}
