"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { SidebarMenuButton } from "@/components/ui/sidebar";

type AppSidebarButtonProps = {
  href: string;
  title: string;
  children: ReactNode;
};

export function AppSidebarButton({ href, title, children }: AppSidebarButtonProps) {
  const pathname = usePathname();

  return (
    <SidebarMenuButton
      isActive={pathname === href || pathname.startsWith(`${href}/`)}
      render={<Link href={href} />}
      tooltip={title}
    >
      {children}
    </SidebarMenuButton>
  );
}
