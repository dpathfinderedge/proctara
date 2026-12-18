"use client";
import { pageStack } from "@/components/ui/styles";
import { useState, useEffect } from "react";
import type { z } from "zod";
import type { meResponse } from "@proctara/contracts";
import { announceContextChange, auth, checked, command } from "@/lib/identity";
import { ActionForm, type Field } from "./form";
import { Card } from "@/components/ui/card";
type Me = z.infer<typeof meResponse>;
const password: Field = {
  name: "password",
  label: "Current password",
  type: "password",
  complete: "current-password",
};
export function Account({ me }: { me: Me }) {
  const [enrollment, setEnrollment] = useState<{
    totpURI: string;
    backupCodes: string[];
  } | null>(null);
  const [sessions, setSessions] = useState<
    {
      id: string;
      userAgent: string | null;
      current: boolean;
      createdAt: string;
    }[]
  >([]);
  const [notices, setNotices] = useState<
    { id: string; message: string; readAt: string | null }[]
  >([]);
  const [error, setError] = useState("");
  useEffect(() => {
    Promise.all([
      command<typeof sessions>("sessions"),
      command<{ items: typeof notices }>("notices"),
    ])
      .then(([s, n]) => {
        setSessions(s);
        setNotices(n.items);
      })
      .catch(() => setError("Account activity could not be loaded."));
  }, []);
  return (
    <div className={pageStack}>
      <Card>
        <h2>Profile</h2>
        <p>{me.email}</p>
        <ActionForm
          fields={[
            { name: "name", label: "Display name", initial: me.name, max: 100 },
          ]}
          submit="Update profile"
          run={async (d) => {
            checked(await auth.updateUser({ name: d.name ?? "" }));
            return "Profile updated.";
          }}
        />
      </Card>
      <Card>
        <h2>Password</h2>
        <ActionForm
          fields={[
            password,
            {
              name: "newPassword",
              label: "New password",
              type: "password",
              min: 12,
              max: 128,
              complete: "new-password",
            },
          ]}
          submit="Change password"
          run={async (d) => {
            checked(
              await auth.changePassword({
                currentPassword: d.password ?? "",
                newPassword: d.newPassword ?? "",
                revokeOtherSessions: true,
              }),
            );
            return "Password changed. Other sessions were revoked.";
          }}
        />
      </Card>
      <Card>
        <h2>Two-factor authentication</h2>
        <p>
          {me.twoFactorEnabled
            ? "Authenticator enrolled."
            : "Use an authenticator app to protect this account."}
        </p>
        {!me.twoFactorEnabled && !enrollment && (
          <ActionForm
            fields={[password]}
            submit="Set up authenticator"
            run={async (d) => {
              const result = checked(
                await auth.twoFactor.enable({
                  password: d.password ?? "",
                  method: "totp",
                }),
              );
              if (result.method !== "totp")
                throw Error("Authenticator setup could not be completed.");
              setEnrollment(result);
            }}
          />
        )}
        {enrollment && (
          <>
            <p>Enter this setup key into your authenticator app.</p>
            <code>
              {new URL(enrollment.totpURI).searchParams.get("secret")}
            </code>
            <p>Store your recovery codes before continuing.</p>
            <ul>
              {enrollment.backupCodes.map((code) => (
                <li key={code}>
                  <code>{code}</code>
                </li>
              ))}
            </ul>
          </>
        )}
        {(enrollment || (me.twoFactorEnabled && !me.secondFactorVerified)) && (
          <ActionForm
            fields={[
              {
                name: "code",
                label: "Authenticator code",
                complete: "one-time-code",
              },
            ]}
            submit="Verify authenticator"
            run={async (d) => {
              checked(await auth.twoFactor.verifyTotp({ code: d.code ?? "" }));
              location.assign("/workspace");
            }}
          />
        )}
        {me.twoFactorEnabled && (
          <details>
            <summary>Manage recovery codes</summary>
            <ActionForm
              fields={[password]}
              submit="Generate replacement codes"
              run={async (d) => {
                const result = checked(
                  await auth.twoFactor.generateBackupCodes({
                    password: d.password ?? "",
                  }),
                );
                return (
                  "Save these replacement codes: " +
                  result.backupCodes.join("  ")
                );
              }}
            />
          </details>
        )}
      </Card>
      <Card>
        <h2>Sessions</h2>
        {error && <p role="alert">{error}</p>}
        <ul>
          {sessions.map((s) => (
            <li key={s.id}>
              <strong>{s.current ? "This session" : "Other session"}</strong> ·{" "}
              {new Date(s.createdAt).toLocaleDateString()}
              <p>{s.userAgent}</p>
              {!s.current && (
                <ActionForm
                  fields={[]}
                  variant="danger"
                  submit="Revoke session"
                  run={async () => {
                    await command("sessions/" + s.id, "DELETE");
                    setSessions((prev) =>
                      prev.filter((item) => item.id !== s.id),
                    );
                  }}
                />
              )}
            </li>
          ))}
        </ul>
        <ActionForm
          fields={[]}
          variant="secondary"
          submit="Sign out"
          run={async () => {
            checked(await auth.signOut());
            announceContextChange();
            sessionStorage.clear();
            location.assign("/login");
          }}
        />
      </Card>
      <Card>
        <h2>Notifications</h2>
        {!notices.length && <p>No notifications.</p>}
        <ul>
          {notices.map((n) => (
            <li key={n.id}>
              {n.message}
              {!n.readAt && (
                <ActionForm
                  fields={[]}
                  variant="secondary"
                  submit="Mark read"
                  run={async () => {
                    await command("notices/" + n.id + "/read", "POST", {});
                    setNotices((prev) =>
                      prev.map((item) =>
                        item.id === n.id
                          ? { ...item, readAt: new Date().toISOString() }
                          : item,
                      ),
                    );
                  }}
                />
              )}
            </li>
          ))}
        </ul>
        <ActionForm
          fields={[]}
          submit={
            me.optionalNotices
              ? "Turn off optional notices"
              : "Turn on optional notices"
          }
          run={async () => {
            await command("preferences", "PATCH", {
              optionalNotices: !me.optionalNotices,
            });
            location.reload();
          }}
        />
        <p>
          Assignment updates, security and account notices are always enabled.
          Optional notices include assignment reminders.
        </p>
      </Card>
    </div>
  );
}
