import { Header } from "@/components/header";
import type { ConsoleRole } from "@/lib/auth";
import { cn } from "@/lib/utils";

export function ConsoleFrame({
  role,
  wide = false,
  children,
}: {
  role: ConsoleRole;
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "mx-auto flex w-full flex-col px-4 pb-16 sm:px-6",
        wide ? "max-w-6xl" : "max-w-3xl",
      )}
    >
      <Header role={role} />
      <main className="flex flex-col gap-6">{children}</main>
    </div>
  );
}
