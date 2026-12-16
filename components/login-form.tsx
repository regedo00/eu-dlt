"use client";

import { useActionState, useState } from "react";
import { signIn, type LoginState } from "@/app/login/actions";
import { FormField } from "@/components/form-field";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const start: LoginState = { error: "" };

export function LoginForm({ notice }: { notice: string }) {
  const [state, action, pending] = useActionState(signIn, start);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const message = state.error || notice;
  return (
    <form action={action} className="grid gap-4">
      <FormField label="Email" htmlFor="email">
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </FormField>
      <FormField label="Password" htmlFor="password">
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </FormField>
      {message ? <Notice tone="error">{message}</Notice> : null}
      <Button type="submit" disabled={pending}>
        {pending ? "Signing in" : "Sign in"}
      </Button>
    </form>
  );
}
