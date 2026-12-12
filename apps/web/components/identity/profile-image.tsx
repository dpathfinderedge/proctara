"use client";
import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PrivateImage } from "./private-image";
export function ProfileImage({
  organizationId,
  userId,
}: {
  organizationId: string;
  userId: string;
}) {
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <div className="identity-stack organization-panel">
        <PrivateImage
          organizationId={organizationId}
          userId={userId}
          purpose="avatar"
        />
      </div>
    </QueryClientProvider>
  );
}
