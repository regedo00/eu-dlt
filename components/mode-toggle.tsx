"use client";

import { useEffect, useState } from "react";
import { Check, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useMessages } from "@/components/messages-provider";
import { cn } from "@/lib/utils";

export function ModeToggle({ appearance = "default" }: { appearance?: "default" | "public" }) {
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const current = mounted ? theme : undefined;
  const copy = useMessages().themeToggle;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={copy.label}
        className={cn(
          buttonVariants({ variant: "outline", size: "icon" }),
          appearance === "public" &&
            "size-11 rounded-none border-0 border-l-[1.5px] border-[var(--ink)] bg-transparent shadow-none hover:bg-[var(--paper-2)]",
        )}
      >
        <Sun className="dark:hidden" />
        <Moon className="hidden dark:block" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => setTheme("light")}>
          {copy.light}
          {current === "light" ? <Check className="ml-auto" /> : null}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setTheme("dark")}>
          {copy.dark}
          {current === "dark" ? <Check className="ml-auto" /> : null}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setTheme("system")}>
          {copy.system}
          {current === "system" ? <Check className="ml-auto" /> : null}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
