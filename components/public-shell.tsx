import { MapSkipLink } from "@/components/map-skip-link";
import { MessagesProvider } from "@/components/messages-provider";
import { PublicHeader } from "@/components/public-header";
import { SiteFooter } from "@/components/site-footer";
import { messages } from "@/lib/messages";

export function PublicShell({
  entities,
  links,
  children,
}: {
  entities: number;
  links: number;
  children: React.ReactNode;
}) {
  return (
    <MessagesProvider value={messages()}>
      <div className="public-shell min-h-svh p-2.5">
        <div className="flex min-h-[calc(100svh-1.25rem)] flex-col border-[1.5px] border-[var(--ink)] bg-[var(--paper)]">
          <MapSkipLink />
          <PublicHeader entities={entities} links={links} />
          <div className="flex min-h-0 flex-1 flex-col">{children}</div>
          <SiteFooter />
        </div>
      </div>
    </MessagesProvider>
  );
}
