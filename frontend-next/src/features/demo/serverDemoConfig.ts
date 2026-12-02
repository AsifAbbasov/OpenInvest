/** Demo gate only; ordinary OpenInvest runtime retains its existing behavior. */
export type DemoEnv = Record<string, string | undefined>;
export type DemoConfig = Readonly<{
  publicOrigin: string;
  privateOrigin: string;
  seededEmail: string;
  databaseIdentity: string;
}>;

export function readDemoConfig(env: DemoEnv): DemoConfig | null {
  if (env.NEXT_PUBLIC_OPENINVEST_DEMO_BUILD !== "1" || env.OPENINVEST_DEMO_GATE_ENABLED !== "1") return null;
  if ((env.NEXT_PUBLIC_OPENINVEST_API_BASE_URL ?? "") !== "") return null;
  // Operator declaration is required but never counts as proof: ingress tests are a separate gate.
  if (env.OPENINVEST_DEMO_EXISTING_INGRESS_RAW_TARGET_VERIFIED !== "1") return null;
  if (env.OPENINVEST_DEV_AUTH_BYPASS === "1" || env.OPENINVEST_REFRESH_COOKIE_INSECURE === "1" || env.OPENINVEST_ALLOW_EPHEMERAL_ACCESS_TOKEN_SECRET === "1") return null;
  const seededEmail=env.OPENINVEST_DEMO_SEEDED_EMAIL ?? "";
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+$/.test(seededEmail) || seededEmail.length > 254) return null;
  const databaseIdentity=env.OPENINVEST_DEMO_DATABASE_ID ?? "";
  if (!/^oi_demo_[a-z0-9_]{6,64}$/.test(databaseIdentity)) return null;
  try {
    const publicURL=new URL(env.OPENINVEST_DEMO_PUBLIC_ORIGIN ?? "");
    const privateURL=new URL(env.OPENINVEST_DEMO_PRIVATE_GO_ORIGIN ?? "");
    if (publicURL.protocol !== "https:" || !publicURL.hostname || publicURL.username || publicURL.password || publicURL.pathname !== "/" || publicURL.search || publicURL.hash) return null;
    if (privateURL.protocol !== "http:" || !["127.0.0.1","openinvest-go","openinvest-demo-go"].includes(privateURL.hostname) || !privateURL.port || privateURL.username || privateURL.password || privateURL.pathname !== "/" || privateURL.search || privateURL.hash) return null;
    // Network-only private origin is a deployment condition, not established by this syntax check.
    return { publicOrigin:publicURL.origin, privateOrigin:privateURL.origin, seededEmail, databaseIdentity };
  } catch { return null; }
}

export function validateDemoBuildEnvironment(env: DemoEnv): void {
  const flag=env.NEXT_PUBLIC_OPENINVEST_DEMO_BUILD;
  const gate=env.OPENINVEST_DEMO_GATE_ENABLED;
  if (flag !== undefined && flag !== "0" && flag !== "1") throw new Error("Invalid demo build selector");
  if (gate !== undefined && gate !== "0" && gate !== "1") throw new Error("Invalid demo gateway selector");
  if (flag === "1" || gate === "1") {
    if (!readDemoConfig(env)) throw new Error("Demo gateway build configuration is missing or conflicting");
  }
}

/** Runtime only. A build-time environment declaration cannot replace the raw guard. */
export function assertDemoRawIngressRuntime(env: DemoEnv): void {
  if (env.NEXT_PUBLIC_OPENINVEST_DEMO_BUILD === "1" &&
      !/^[a-f0-9]{64}$/.test(env.OPENINVEST_DEMO_RAW_INGRESS_KEY ?? "")) {
    throw new Error("Raw ingress entrypoint was not initialized");
  }
}
