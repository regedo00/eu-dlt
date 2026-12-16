import { signOut } from "@/app/login/actions";
import { AdminNav } from "@/components/admin-nav";
import { ModeToggle } from "@/components/mode-toggle";
import { Button } from "@/components/ui/button";
import type { ConsoleRole } from "@/lib/auth";

export function Header({ role }: { role: ConsoleRole }) {
  return (
    <header className="mb-8 flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border py-4">
      <a href="/drafts" className="text-sm font-semibold tracking-tight">
        EU-DLT
      </a>
      <nav className="ml-auto flex flex-wrap items-center gap-1">
        <AdminNav role={role} />
        <form action={signOut}>
          <Button type="submit" variant="ghost">
            Sign out
          </Button>
        </form>
        <ModeToggle />
      </nav>
    </header>
  );
}
