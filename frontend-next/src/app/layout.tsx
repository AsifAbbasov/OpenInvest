import type { Metadata } from "next";
import type { ReactNode } from "react";
import { connection } from "next/server";

import { AuthShell } from "@/features/auth/components/AuthShell";
import { LocaleProvider } from "@/features/locale/LocaleProvider";
import { assertDemoRawIngressRuntime, readDemoConfig } from "@/features/demo/serverDemoConfig";

import "@/styles/tokens.css";
import "./styles.css";

export const metadata: Metadata = {
  title: "OpenInvest",
  description: "Privacy-first personal capital analytics.",
};

export default async function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  // Fail closed for demo HTML unless the process is running under the raw HTTP ingress wrapper.
  if (process.env.NEXT_PUBLIC_OPENINVEST_DEMO_BUILD === "1" ||
      process.env.OPENINVEST_DEMO_GATE_ENABLED === "1") {
    await connection();
    if (readDemoConfig(process.env) === null) throw new Error("Demonstration runtime unavailable");
    assertDemoRawIngressRuntime(process.env);
  }
  return (
    <html lang="ru">
      <body>
        <LocaleProvider><AuthShell>{children}</AuthShell></LocaleProvider>
      </body>
    </html>
  );
}
