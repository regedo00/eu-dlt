import { ModeToggle } from "@/components/mode-toggle";
import { LoginForm } from "@/components/login-form";
import { Card, CardContent } from "@/components/ui/card";

const notices: Record<string, string> = {
  "not-admin": "This account is not an admin.",
  config: "The server is missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.",
  schema: "The admin tables are not in the database yet.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string }>;
}) {
  const noticeKey = (await searchParams).notice ?? "";
  return (
    <main className="mx-auto flex min-h-svh w-full max-w-md flex-col justify-center px-4 py-12">
      <div className="mb-8 flex items-center justify-between">
        <p className="text-sm font-semibold tracking-tight">EU-DLT</p>
        <ModeToggle />
      </div>
      <div className="mb-6 grid gap-2">
        <h1 className="text-2xl font-semibold tracking-tight text-balance">Sign in</h1>
        <p className="text-sm leading-6 text-muted-foreground">
          Admin console. There is no public registration.
        </p>
      </div>
      <Card>
        <CardContent>
          <LoginForm notice={notices[noticeKey] ?? ""} />
        </CardContent>
      </Card>
    </main>
  );
}
