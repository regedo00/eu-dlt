import { Alert, AlertDescription } from "@/components/ui/alert";

export function Notice({
  tone,
  children,
}: {
  tone: "error" | "ok";
  children: React.ReactNode;
}) {
  const ok = tone === "ok";
  return (
    <Alert variant={ok ? "default" : "destructive"} role={ok ? "status" : "alert"}>
      <AlertDescription className={ok ? "text-foreground" : undefined}>
        {children}
      </AlertDescription>
    </Alert>
  );
}
