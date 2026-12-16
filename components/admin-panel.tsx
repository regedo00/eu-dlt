"use client";

import { useActionState, useState } from "react";
import { createAdmin, removeAdmin, type AdminState } from "@/app/admins/actions";
import { FormField } from "@/components/form-field";
import { Notice } from "@/components/notice";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

const start: AdminState = { error: "", ok: false };

export function AdminPanel({
  admins,
  notice,
}: {
  admins: { userId: string; email: string; role: string }[];
  notice: string;
}) {
  const [state, action, pending] = useActionState(createAdmin, start);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Add an admin</CardTitle>
          <CardDescription>
            The new user can insert a draft and approve it. They cannot add or remove users.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form action={action} className="grid gap-4">
            <FormField label="Email" htmlFor="admin-email">
              <Input
                id="admin-email"
                name="email"
                type="email"
                autoComplete="off"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </FormField>
            <FormField label="Password" htmlFor="admin-password">
              <Input
                id="admin-password"
                name="password"
                type="password"
                autoComplete="new-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </FormField>
            <FormField label="Confirm password" htmlFor="admin-confirm">
              <Input
                id="admin-confirm"
                name="confirm"
                type="password"
                autoComplete="new-password"
                required
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
              />
            </FormField>
            {state.error ? <Notice tone="error">{state.error}</Notice> : null}
            {state.ok ? (
              <Notice tone="ok">Admin created. Share the password with them outside this page.</Notice>
            ) : null}
            {notice ? (
              <Notice tone={notice.startsWith("Removed") ? "ok" : "error"}>{notice}</Notice>
            ) : null}
            <Button type="submit" disabled={pending}>
              {pending ? "Creating" : "Create admin"}
            </Button>
          </form>
        </CardContent>
      </Card>
      <div className="overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Email</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {admins.map((admin) => (
              <TableRow key={admin.userId}>
                <TableCell className="whitespace-normal">
                  {admin.email || <span className="font-mono text-xs break-all">{admin.userId}</span>}
                </TableCell>
                <TableCell>
                  <Badge variant={admin.role === "super_admin" ? "default" : "secondary"}>
                    {admin.role}
                  </Badge>
                </TableCell>
                <TableCell className="whitespace-normal">
                  {admin.role === "admin" ? (
                    <form action={removeAdmin}>
                      <input type="hidden" name="user_id" value={admin.userId} />
                      <Button variant="outline" type="submit">
                        Remove
                      </Button>
                    </form>
                  ) : (
                    <span className="text-muted-foreground">Created outside this console</span>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
