import type { ComponentProps } from "react";
import { Icon } from "./Icon.tsx";

export type NoticeProps = ComponentProps<"div"> & {
  /** `bad` is an error or a warning: neutral, with a heavy edge, a mark and its words. */
  tone?: "bad" | undefined;
  as?: "p" | "div";
};

export function Notice({ tone, as = "p", className, children, ...rest }: NoticeProps) {
  const Tag = as as "div";
  return (
    <Tag className={["notice", tone, className].filter(Boolean).join(" ")} {...rest}>
      {tone && <Icon name="alert" />}
      {children}
    </Tag>
  );
}
