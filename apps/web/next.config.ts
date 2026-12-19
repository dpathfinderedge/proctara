import type { NextConfig } from "next";
const config: NextConfig = {
  logging: { incomingRequests: false },
  async headers() {
    return [
      {
        source: "/reset-password",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "no-store" },
        ],
      },
    ];
  },
  async rewrites() {
    const origin = process.env.API_ORIGIN;
    if (!origin)
      throw Error(
        "Set API_ORIGIN to the Express API origin before building or starting the web app.",
      );
    return [
      { source: "/api/live", destination: origin + "/api/live" },
      { source: "/api/auth/:path*", destination: origin + "/api/auth/:path*" },
      { source: "/api/v1/:path*", destination: origin + "/api/v1/:path*" },
    ];
  },
};
export default config;
