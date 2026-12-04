import type { NextConfig } from "next";
const config: NextConfig = {
  async rewrites() {
    const origin = process.env.API_ORIGIN;
    if (!origin)
      throw Error(
        "Set API_ORIGIN to the Express API origin before building or starting the web app.",
      );
    return [
      { source: "/api/auth/:path*", destination: origin + "/api/auth/:path*" },
      { source: "/api/v1/:path*", destination: origin + "/api/v1/:path*" },
    ];
  },
};
export default config;
