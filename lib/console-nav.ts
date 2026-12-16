// Which admin link is the current page. Entities is not also Drafts.

export function navCurrent(pathname: string, href: string): boolean {
  if (href === "/drafts/entities") {
    return pathname === "/drafts/entities" || pathname.startsWith("/drafts/entities/");
  }
  if (href === "/drafts") {
    return (
      pathname === "/drafts" ||
      (pathname.startsWith("/drafts/") && !pathname.startsWith("/drafts/entities"))
    );
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}
