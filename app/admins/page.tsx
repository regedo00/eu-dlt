import { redirect } from "next/navigation";
import { AdminPanel } from "@/components/admin-panel";
import { ConsoleFrame } from "@/components/console-frame";
import { Notice } from "@/components/notice";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createSecretClient } from "@/lib/supabase/secret";

const notices: Record<string, string> = {
  removed: "Removed.",
  "remove-failed": "That admin was not removed.",
};

export default async function AdminsPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string }>;
}) {
  const me = await requireAdmin();
  if (me.role !== "super_admin") redirect("/drafts");
  const noticeKey = (await searchParams).notice ?? "";

  const supabase = await createClient();
  if (!supabase) {
    return (
      <ConsoleFrame role={me.role}>
        <Notice tone="error">The server is missing its Supabase URL or publishable key.</Notice>
      </ConsoleFrame>
    );
  }
  const { data: rows } = await supabase
    .from("admin_users")
    .select("user_id, role, created_at")
    .order("created_at", { ascending: true });

  let emails = new Map<string, string>();
  let secretError = "";
  try {
    const secret = createSecretClient();
    for (let page = 1; page <= 5; page += 1) {
      const { data, error } = await secret.auth.admin.listUsers({ page, perPage: 200 });
      if (error) {
        secretError = "The user list could not be loaded.";
        break;
      }
      for (const user of data.users) {
        if (user.email) emails.set(user.id, user.email);
      }
      if (data.users.length < 200) break;
    }
  } catch {
    secretError = "SUPABASE_SECRET_KEY is not set on the server.";
  }

  const admins = (rows ?? []).map((row) => ({
    userId: row.user_id,
    email: emails.get(row.user_id) ?? "",
    role: row.role,
  }));

  return (
    <ConsoleFrame role={me.role}>
      <div className="grid gap-2">
        <h1 className="text-2xl font-semibold tracking-tight text-balance">Admins</h1>
        <p className="max-w-prose text-sm leading-6 text-muted-foreground">
          A super admin adds and removes admin users here. There is no signup page.
        </p>
      </div>
      {secretError ? <Notice tone="error">{secretError}</Notice> : null}
      <AdminPanel key={admins.length} admins={admins} notice={notices[noticeKey] ?? ""} />
    </ConsoleFrame>
  );
}
