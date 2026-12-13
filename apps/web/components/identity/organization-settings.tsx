"use client";
import { control, check } from "@/components/ui/styles";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { organizationSettings } from "@proctara/contracts";
import type { z } from "zod";
import { command } from "@/lib/identity";
import { Card } from "@/components/ui/card";
import { ActionForm } from "./form";
import type { OrganizationProps } from "./organization-panel";
import { PrivateImage } from "./private-image";
export function Settings(props: OrganizationProps) {
  const data = useQuery({
    queryKey: ["organization-settings", props.userId, props.organizationId],
    queryFn: async () =>
      organizationSettings.parse(
        await command(
          "organization/settings",
          "GET",
          undefined,
          props.organizationId,
        ),
      ),
  });
  if (data.isPending) return <p role="status">Loading settings…</p>;
  if (data.error) return <p role="alert">{data.error.message}</p>;
  return (
    <>
      <SettingsForm {...props} settings={data.data} />
      <Card>
        <PrivateImage {...props} purpose="logo" />
        <PrivateImage {...props} purpose="avatar" />
      </Card>
    </>
  );
}
function SettingsForm({
  settings,
  ...props
}: OrganizationProps & { settings: z.infer<typeof organizationSettings> }) {
  const client = useQueryClient();
  const [dateFormat, setDateFormat] = useState(settings.dateFormat);
  const [release, setRelease] = useState(settings.defaultReleasePolicy);
  const [shuffle, setShuffle] = useState(settings.defaultShuffle);
  const [notices, setNotices] = useState(settings.cohortNotices);
  return (
    <Card>
      <h2>Branding and defaults</h2>
      <p>
        Assessment defaults apply when creating new assessments. Existing
        versions and attempts retain their settings.
      </p>
      <ActionForm
        layout="columns"
        fields={[
          {
            name: "name",
            label: "Organization name",
            initial: settings.name,
            min: 2,
            max: 100,
          },
          {
            name: "contactEmail",
            label: "Contact email",
            initial: settings.contactEmail,
            min: 0,
            max: 254,
          },
          {
            name: "description",
            label: "Organization description",
            initial: settings.description,
            min: 0,
            max: 1000,
          },
          {
            name: "timezone",
            label: "Timezone (IANA)",
            initial: settings.timezone,
            max: 100,
          },
          {
            name: "defaultDurationMinutes",
            label: "Default duration in minutes",
            initial: String(settings.defaultDurationMinutes),
          },
          {
            name: "defaultAttempts",
            label: "Default attempts",
            initial: String(settings.defaultAttempts),
          },
        ]}
        submit="Save organization settings"
        run={async (values) => {
          const input = organizationSettings.parse({
            ...values,
            dateFormat,
            defaultReleasePolicy: release,
            defaultShuffle: shuffle,
            cohortNotices: notices,
          });
          await command(
            "organization/settings",
            "PATCH",
            input,
            props.organizationId,
          );
          await client.invalidateQueries({
            queryKey: [
              "organization-settings",
              props.userId,
              props.organizationId,
            ],
          });
          return "Organization settings saved.";
        }}
      >
        <label>
          Date format
          <select
            className={control}
            value={dateFormat}
            onChange={(e) =>
              setDateFormat(
                organizationSettings.shape.dateFormat.parse(e.target.value),
              )
            }
          >
            <option value="iso">Year-month-day</option>
            <option value="day-first">Day/month/year</option>
            <option value="month-first">Month/day/year</option>
          </select>
        </label>
        <label>
          Default result release
          <select
            className={control}
            value={release}
            onChange={(e) =>
              setRelease(
                organizationSettings.shape.defaultReleasePolicy.parse(
                  e.target.value,
                ),
              )
            }
          >
            <option value="manual">Manual release</option>
            <option value="immediate">When grading completes</option>
            <option value="scheduled">Scheduled release</option>
          </select>
        </label>
        <label>
          <input
            className={check}
            type="checkbox"
            checked={shuffle}
            onChange={(e) => setShuffle(e.target.checked)}
          />
          Shuffle questions by default
        </label>
        <label>
          <input
            className={check}
            type="checkbox"
            checked={notices}
            onChange={(e) => setNotices(e.target.checked)}
          />
          Notify learners when added to a cohort (respects personal preferences)
        </label>
      </ActionForm>
    </Card>
  );
}
