import { platformSettings } from "@proctara/contracts";
import { notFound } from "next/navigation";
import { protectedRead } from "@/lib/current-user";
import { DefaultsEditor } from "./defaults-editor";

export default async function Settings() {
  const data = await protectedRead("platform/settings", platformSettings);
  if (!data) notFound();
  return (
    <>
      <header>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
          Platform settings
        </h1>
        <p className="mt-1.5 text-sm text-muted-foreground">
          Set the starting values for new workspaces. Organization admins can
          customize them later.
        </p>
      </header>
      <DefaultsEditor key={data.current.revision} initial={data} />
    </>
  );
}
