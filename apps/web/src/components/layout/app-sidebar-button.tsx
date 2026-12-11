"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { SidebarMenuButton } from "@/components/ui/sidebar";

type AppSidebarButtonProps = {
  href: string;
  /** Active only on this exact path, not on the pages below it. */
  exact?: boolean;
  title: string;
  children: ReactNode;
};

export function AppSidebarButton({ href, exact, title, children }: AppSidebarButtonProps) {
  const pathname = usePathname();

  return (
    <SidebarMenuButton
      isActive={pathname === href || (!exact && pathname.startsWith(`${href}/`))}
      render={<Link href={href} />}
      tooltip={title}
    >
      {children}
    </SidebarMenuButton>
  );
}
