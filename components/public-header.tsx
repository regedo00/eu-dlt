"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import { Menu, Search } from "lucide-react";
import { ModeToggle } from "@/components/mode-toggle";
import { useMessages } from "@/components/messages-provider";
import { fill } from "@/lib/messages";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

function Wordmark() {
  const copy = useMessages();
  return (
    <a href="/" className="inline-flex min-h-11 items-center px-3 text-base font-semibold tracking-tight">
      <span className="inline-flex items-start">
        {copy.brand}
        <span className="ml-1.5 rounded-sm border border-[#003399] bg-transparent px-[3px] font-mono text-[8px] leading-none font-medium tracking-[0.04em] text-[#003399] lowercase dark:border-[#9db7ff] dark:text-[#9db7ff]">
          {copy.nav.beta}
        </span>
      </span>
    </a>
  );
}

function SearchLink({ className }: { className?: string }) {
  return (
    <a
      href="/map#search"
      aria-label={useMessages().nav.search}
      className={cn(
        "inline-flex size-11 items-center justify-center border-l-[1.5px] border-[var(--ink)]",
        className,
      )}
      onClick={(event) => {
        const input = document.getElementById("map-search");
        if (input instanceof HTMLInputElement) {
          event.preventDefault();
          input.focus();
        }
      }}
    >
      <Search className="size-4" />
    </a>
  );
}

export function PublicHeader({ entities, links }: { entities: number; links: number }) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const copy = useMessages();
  const pages = [
    { href: "/timeline", label: copy.nav.timeline },
    { href: "/map", label: copy.nav.map },
    { href: "/about", label: copy.nav.about },
  ];
  const mcpCurrent = pathname === "/mcp";
  const menu = [
    { href: "/mcp", label: copy.nav.mcp },
    ...pages,
    { href: "/map#search", label: copy.nav.search },
    { href: "/login", label: copy.nav.signIn },
  ];
  return (
    <header className="flex items-stretch border-b-[1.5px] border-[var(--ink)]">
      <Wordmark />
      <nav aria-label={copy.nav.main} className="flex min-w-0 items-center pl-1 sm:items-stretch sm:pl-0">
        <a
          href="/mcp"
          aria-current={mcpCurrent ? "page" : undefined}
          className={cn(
            "inline-flex min-h-9 shrink-0 items-center self-center rounded-full bg-[var(--ink)] px-4 text-sm font-medium text-[var(--paper)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            mcpCurrent && "ring-[1.5px] ring-[var(--ink)] ring-offset-2 ring-offset-[var(--paper)]",
          )}
        >
          {copy.nav.mcp}
        </a>
        <div className="hidden items-stretch sm:flex">
          {pages.map((link) => {
            const current = link.href === pathname;
            return (
              <a
                key={link.href}
                href={link.href}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-11 items-center px-3 text-sm",
                  current && "underline underline-offset-4",
                )}
              >
                {link.label}
              </a>
            );
          })}
        </div>
      </nav>
      <div className="ml-auto hidden items-center gap-2 px-3 font-mono text-[11px] tracking-[0.08em] text-[var(--ink-muted)] uppercase sm:flex">
        <span className="size-1.5 rounded-full bg-primary" aria-hidden />
        {fill(copy.nav.counts, { entities, links })}
      </div>
      <SearchLink className="hidden sm:inline-flex" />
      <ModeToggle appearance="public" />
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger
          aria-label={copy.nav.menu}
          aria-expanded={menuOpen}
          className="inline-flex size-11 items-center justify-center border-l-[1.5px] border-[var(--ink)] sm:hidden"
        >
          <Menu className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-44">
          {menu.map((link) => (
            <DropdownMenuItem key={link.href} render={<a href={link.href} />}>
              {link.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );
}
