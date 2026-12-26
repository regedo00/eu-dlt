"use client";

import { usePathname } from "next/navigation";
import { Button } from "@/components/ui/button";
import type { ConsoleRole } from "@/lib/auth";
import { navCurrent } from "@/lib/console-nav";

function NavLink({
  href,
  current,
  children,
}: {
  href: string;
  current: boolean;
  children: React.ReactNode;
}) {
  return (
    <Button
      nativeButton={false}
      variant="ghost"
      className={current ? "bg-card text-foreground" : "text-muted-foreground"}
      render={<a href={href} aria-current={current ? "page" : undefined} />}
    >
      {children}
    </Button>
  );
}

export function AdminNav({ role }: { role: ConsoleRole }) {
  const pathname = usePathname();
  return (
    <>
      <NavLink href="/drafts" current={navCurrent(pathname, "/drafts")}>
        Drafts
      </NavLink>
      <NavLink href="/drafts/entities" current={navCurrent(pathname, "/drafts/entities")}>
        Entities
      </NavLink>
      <NavLink href="/confirmed" current={navCurrent(pathname, "/confirmed")}>
        Confirmed
      </NavLink>
      <NavLink href="/submissions" current={navCurrent(pathname, "/submissions")}>
        Submissions
      </NavLink>
      {role === "super_admin" ? (
        <NavLink href="/admins" current={navCurrent(pathname, "/admins")}>
          Admins
        </NavLink>
      ) : null}
    </>
  );
}
