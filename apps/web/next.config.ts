import type { NextConfig } from "next";

const config: NextConfig = {
  // The browser imports only types from these; the server-side proxy needs nothing from them at runtime.
  transpilePackages: ["@dipro/contracts", "@dipro/domain"],
  poweredByHeader: false,
};
export default config;
