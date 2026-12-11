import { redirect } from "next/navigation";

import { getCurrentUser } from "@/lib/api/server";
import { AuthProvider } from "@/providers/auth-provider";

import { AppSidebar } from "@/components/layout/app-sidebar";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { ToastProvider } from "@/components/ui/toast";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();

  if (!user) redirect("/");

  return (
    <AuthProvider user={user}>
      <ToastProvider>
        <SidebarProvider>
          <AppSidebar />
          <SidebarInset>
            <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
              <SidebarTrigger />
              <div className="ms-auto">
                <ThemeToggle />
              </div>
            </header>
            {children}
          </SidebarInset>
        </SidebarProvider>
      </ToastProvider>
    </AuthProvider>
  );
}
