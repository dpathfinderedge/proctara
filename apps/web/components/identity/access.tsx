"use client";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { useEffect, useState } from "react";
import { auth, checked, command, continueToWorkspace } from "@/lib/identity";
import { ActionForm, type Field } from "./form";
export const flows = [
  "login",
  "register",
  "forgot-password",
  "reset-password",
  "challenge",
  "join",
] as const;
export type Flow = (typeof flows)[number];
const email: Field = {
  name: "email",
  label: "Email address",
  type: "email",
  complete: "email",
  max: 254,
};
const password: Field = {
  name: "password",
  label: "Password",
  type: "password",
  complete: "current-password",
  max: 128,
};
export function Access({ flow }: { flow: Flow }) {
  const [backup, setBackup] = useState(false);
  const [hasInvite, setHasInvite] = useState<boolean | null>(null);
  useEffect(() => {
    if (flow === "join" && location.hash) {
      sessionStorage.setItem("proctara.invitation", location.hash.slice(1));
      history.replaceState(null, "", location.pathname);
    }
    setHasInvite(!!sessionStorage.getItem("proctara.invitation"));
  }, [flow]);
  if ((flow === "join" || flow === "register") && hasInvite === null)
    return <p role="status">Loading account options…</p>;
  if (flow === "join")
    return (
      <>
        <p>Use the verified account that received the invitation.</p>
        <ActionForm
          fields={[]}
          submit="Accept invitation"
          run={async () => {
            const token = sessionStorage.getItem("proctara.invitation");
            if (!token)
              throw Error("Reopen the link from your invitation email.");
            await command("accept", "POST", { token });
            sessionStorage.removeItem("proctara.invitation");
            location.assign("/workspace");
          }}
        />
        <Link href="/login">Sign in</Link> ·{" "}
        <Link href="/register">Create an account</Link>
      </>
    );
  if (flow === "login")
    return (
      <>
        <ActionForm
          fields={[email, password]}
          submit="Sign in"
          run={async (d) => {
            const result = checked(
              await auth.signIn.email({
                email: d.email ?? "",
                password: d.password ?? "",
              }),
            );
            if ("twoFactorRedirect" in result && result.twoFactorRedirect) {
              location.assign("/challenge");
              return;
            }
            continueToWorkspace();
          }}
        />
        <Link href="/forgot-password">Forgot password?</Link> ·{" "}
        <Link href="/register">Create an account</Link>
      </>
    );
  if (flow === "register")
    return (
      <>
        <ActionForm
          key={String(hasInvite)}
          fields={[
            { name: "name", label: "Your name", complete: "name", max: 100 },
            email,
            { ...password, min: 12, complete: "new-password" },
            ...(hasInvite
              ? []
              : [
                  {
                    name: "organization",
                    label: "Organization name",
                    min: 2,
                    max: 100,
                  },
                ]),
          ]}
          submit="Create account"
          run={async (d) => {
            if (!hasInvite)
              sessionStorage.setItem(
                "proctara.organization",
                d.organization ?? "",
              );
            checked(
              await auth.signUp.email({
                name: d.name ?? "",
                email: d.email ?? "",
                password: d.password ?? "",
                callbackURL: location.origin + "/login",
              }),
            );
            return "Check your email to verify your address, then sign in.";
          }}
        />
        <Link href="/login">Already have an account? Sign in</Link>
      </>
    );
  if (flow === "forgot-password")
    return (
      <ActionForm
        fields={[email]}
        submit="Send reset link"
        run={async (d) => {
          checked(
            await auth.requestPasswordReset({
              email: d.email ?? "",
              redirectTo: location.origin + "/reset-password",
            }),
          );
          return "If an account exists, a reset link will arrive by email.";
        }}
      />
    );
  if (flow === "reset-password")
    return (
      <ActionForm
        fields={[
          {
            ...password,
            label: "New password",
            min: 12,
            complete: "new-password",
          },
        ]}
        submit="Reset password"
        run={async (d) => {
          const token = new URLSearchParams(location.search).get("token");
          if (!token) throw Error("Request a new password reset link.");
          checked(
            await auth.resetPassword({ newPassword: d.password ?? "", token }),
          );
          location.assign("/login");
        }}
      />
    );
  return (
    <>
      <ActionForm
        key={String(backup)}
        fields={[
          {
            name: "code",
            label: backup ? "Recovery code" : "Authenticator code",
            complete: "one-time-code",
          },
        ]}
        submit="Verify"
        run={async (d) => {
          const body = { code: d.code ?? "" };
          if (backup) checked(await auth.twoFactor.verifyBackupCode(body));
          else checked(await auth.twoFactor.verifyTotp(body));
          continueToWorkspace();
        }}
      />
      <Button
        type="button"
        variant="ghost"
        disabled={hasInvite === null}
        onClick={() => setBackup(!backup)}
      >
        {backup ? "Use authenticator" : "Use a recovery code"}
      </Button>
    </>
  );
}
