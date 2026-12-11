import type { Metadata } from "next";

import { UserList } from "@/components/user/user-list";

export const metadata: Metadata = { title: "Users" };

export default function UsersPage() {
  return (
    <main className="flex flex-1 flex-col gap-4 p-4">
      <UserList />
    </main>
  );
}
