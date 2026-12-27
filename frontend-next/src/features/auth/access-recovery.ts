import type { ApiResult, AuthData } from "../../common/api/openinvest";
import type { AuthState } from "./session";

type Failure = Extract<ApiResult<never>, { ok: false }>;
type AccessResult = { ok: true; accessToken: string } | Failure;

export type AccessRecoveryRuntime = {
  getState: () => AuthState;
  // Must change on login/logout, manual refresh and remote auth invalidation.
  // A successful automatic bootstrap must not change this epoch.
  getEpoch: () => string;
  isBlocked: () => boolean;
  bootstrap: () => Promise<ApiResult<AuthData>>;
  decodeBootstrap: (result: ApiResult<AuthData>) => AuthState;
  // The state reference must be updated synchronously before returning.
  commit: (state: AuthState) => void;
  now?: () => number;
};

export type AccessLease = {
  isCurrent: () => boolean;
  // Supply the rejected bearer only for a validated authentication failure.
  authorize: (rejectedToken?: string) => Promise<AccessResult>;
};

const renewalMarginMs = 30_000;

function staleAccess(): Failure {
  return {
    ok: false,
    failureKind: "REQUEST_SETUP",
    message: "The active session changed. Request was not sent.",
  };
}

function invalidSessionResponse(): Failure {
  return {
    ok: false,
    failureKind: "INVALID_RESPONSE",
    message: "Invalid session response. Please retry.",
  };
}

// Per AuthShell instance, not a process-wide token cache. Never rotate the
// refresh cookie here; the runtime uses the existing non-rotating bootstrap.
export function createAccessRecovery(runtime: AccessRecoveryRuntime) {
  const now = runtime.now ?? Date.now;
  type Scope = { principal: string; epoch: string };
  let flight: (Scope & { promise: Promise<AccessResult> }) | null = null;
  let limited: (Scope & { until: number; result: Failure }) | null = null;

  function sameScope(left: Scope, right: Scope) {
    return left.principal === right.principal && left.epoch === right.epoch;
  }

  function currentState(scope: Scope) {
    const state = runtime.getState();
    if (runtime.isBlocked() || runtime.getEpoch() !== scope.epoch ||
        state.status !== "authenticated" || state.user.id !== scope.principal) {
      return null;
    }
    return state;
  }

  function usable(state: Extract<AuthState, { status: "authenticated" }>) {
    const expires = Date.parse(state.session.accessTokenExpiresAt);
    return state.session.accessToken.length > 0 && Number.isFinite(expires) &&
      expires > now() + renewalMarginMs;
  }

  async function restore(scope: Scope): Promise<AccessResult> {
    if (!currentState(scope)) return staleAccess();
    let result: ApiResult<AuthData>;
    try {
      result = await runtime.bootstrap();
    } catch {
      return { ok: false, failureKind: "NETWORK", message: "Session restoration failed. Please retry." };
    }
    if (!currentState(scope)) return staleAccess();
    if (!result.ok) {
      // Only a validated authentication rejection proves the cookie is invalid.
      if (result.status === 401 && result.failureKind === "AUTHENTICATION") {
        runtime.commit(runtime.decodeBootstrap(result));
      } else if (result.status === 429) {
        const seconds = result.retryAfterSeconds;
        const wait = typeof seconds === "number" && Number.isSafeInteger(seconds) && seconds > 0
          ? seconds : 60;
        limited = { ...scope, until: now() + wait * 1000, result };
      }
      return result;
    }
    const next = runtime.decodeBootstrap(result);
    if (next.status !== "authenticated") return invalidSessionResponse();
    if (next.user.id !== scope.principal) {
      runtime.commit({ status: "anonymous", message: "The signed-in account changed in another tab." });
      return { ok: false, status: 401, failureKind: "AUTHENTICATION", message: "The signed-in account changed in another tab." };
    }
    if (!usable(next)) return invalidSessionResponse();
    runtime.commit(next);
    return { ok: true, accessToken: next.session.accessToken };
  }

  function capture(presentedToken: string): AccessLease | null {
    const state = runtime.getState();
    if (runtime.isBlocked() || state.status !== "authenticated" ||
        presentedToken === "" || state.session.accessToken !== presentedToken) return null;
    const scope = { principal: state.user.id, epoch: runtime.getEpoch() };
    return {
      isCurrent: () => currentState(scope) !== null,
      async authorize(rejectedToken) {
        const current = currentState(scope);
        if (!current) return staleAccess();
        if (usable(current) && current.session.accessToken !== rejectedToken) {
          return { ok: true, accessToken: current.session.accessToken };
        }
        if (limited && sameScope(limited, scope) && now() < limited.until) return limited.result;
        if (!flight || !sameScope(flight, scope)) {
          const pending = Promise.resolve().then(() => restore(scope));
          const entry = { ...scope, promise: pending };
          flight = entry;
          const clear = () => { if (flight === entry) flight = null; };
          void pending.then(clear, clear);
        }
        const result = await flight.promise;
        if (!result.ok) return result;
        if (!currentState(scope)) return staleAccess();
        // Do not resend a bearer that the server has already rejected.
        if (result.accessToken === rejectedToken) {
          return { ok: false, status: 401, failureKind: "AUTHENTICATION", message: "Session restoration did not replace the rejected access token." };
        }
        return result;
      },
    };
  }

  return { capture };
}
