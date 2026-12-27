"use client";
import { useLocale } from "@/features/locale/LocaleProvider";

import { usePathname } from "next/navigation";
import { restoreReplacedFocus } from "@/common/presentation/focus-handoff";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  bootstrapSession,
  login,
  logout,
  refreshSession,
  register,
  type ApiResult,
  type AuthData,
  type AuthSession,
  type LoginPayload,
  type RegisterPayload,
} from "@/common/api/openinvest";

import { AuthForm } from "@/features/auth/components/AuthForm";
import { ApplicationShell } from "@/features/navigation/components/ApplicationShell";

import {
  anonymousState,
  applyAuthResult,
  applyBootstrapResult,
  preserveConfirmedRefreshNotice,
  initializingState,
  logoutActiveSession,
  refreshActiveSession,
  temporarilyUnavailableState,
  type AuthState,
  type SessionOperation,
  type SessionOperationState,
} from "@/features/auth/session";
import {
  announceAuthChange,
  logoutWithCurrentProof,
  refreshWithCurrentProof,
  subscribeAuthChanges,
  withAuthLock,
  withProtectedAuthLock,
} from "@/features/auth/session-coordination";

import { createAccessRecovery, type AccessLease } from "@/features/auth/access-recovery";

type AuthContextValue = {
  state: AuthState;
  accessToken: string;
  principalId: string;
  pendingOperation: SessionOperation | null;
  captureAccess: (presentedToken: string) => AccessLease | null;
  getCurrentAccessToken: () => string;
  refresh: () => Promise<ApiResult<AuthSession>>;
  signOut: (allSessions?: boolean) => Promise<ApiResult<{ revoked: boolean }>>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthShell({ children }: Readonly<{ children: ReactNode }>) {
  const { t, m } = useLocale();
  const pathname = usePathname();

  const [state, setReactState] = useState<AuthState>(() => initializingState());
  const [sessionRevision, setSessionRevision] = useState(0);
  const sessionRevisionRef = useRef(0);
  const replacedFocus = useRef<Element | null>(null);

  const [pendingOperation, setPendingOperation] =
    useState<SessionOperation | null>(null);

  const stateRef = useRef<AuthState>(state);

  const operationRef = useRef<SessionOperationState>({
    generation: 0,
    pending: null,
  });

  const bootstrapRequestRef = useRef<Promise<ApiResult<AuthData>> | null>(null);
  const remoteNotificationSequence = useRef(0);

  // All auth state transitions update the authoritative ref synchronously.
  // A recovery lease must not observe a previous render after a commit.
  const setState = useCallback((update: AuthState | ((current: AuthState) => AuthState), preserveSession = false) => {
    const previous = stateRef.current;
    const next = typeof update === "function" ? update(previous) : update;
    const sessionChanged = previous.status !== next.status ||
      (previous.status === "authenticated" && next.status === "authenticated" &&
        (previous.user.id !== next.user.id || previous.session !== next.session));
    if (!preserveSession && sessionChanged) {
      const active = typeof document === "undefined" ? null : document.activeElement;
      if (active && active !== document.body && active !== document.documentElement) replacedFocus.current = active;
      sessionRevisionRef.current += 1;
      setSessionRevision(sessionRevisionRef.current);
    }
    stateRef.current = next;
    setReactState(next);
  }, []);

  const recoveryLifecycle = useRef({ active: false, epoch: 0 });
  const remoteRecoveryPending = useRef(false);
  const verificationPath = pathname === "/auth/verify";

  useLayoutEffect(() => {
    const origin = replacedFocus.current;
    replacedFocus.current = null;
    if (!verificationPath) restoreReplacedFocus(origin, document.querySelector<HTMLElement>("[data-oi-session-target]"));
  }, [sessionRevision, verificationPath]);

  useLayoutEffect(() => {
    recoveryLifecycle.current.active = !verificationPath;
    // Verification is outside the authenticated shell. Do not reuse a session
    // that was current before entering that route when the shell returns.
    if (verificationPath) {
      bootstrapRequestRef.current = null;
      if (stateRef.current.status !== "initializing") setState(initializingState());
    }
    return () => {
      recoveryLifecycle.current.active = false;
      recoveryLifecycle.current.epoch += 1;
    };
  }, [verificationPath, setState]);

  const [accessRecovery] = useState(() => {
    const getEpoch = () => `${recoveryLifecycle.current.epoch}:${operationRef.current.generation}:${remoteNotificationSequence.current}`;
    const isBlocked = () => !recoveryLifecycle.current.active ||
      operationRef.current.pending !== null || remoteRecoveryPending.current;
    return createAccessRecovery({
      getState: () => stateRef.current,
      getEpoch,
      isBlocked,
      bootstrap: () => {
        const epoch = getEpoch();
        // Recheck after acquiring the same lock as login, refresh and logout.
        return withAuthLock<ApiResult<AuthData>>(async () => {
          if (isBlocked() || getEpoch() !== epoch) {
            return { ok: false, failureKind: "REQUEST_SETUP", message: "The active session changed. Request was not sent." };
          }
          return bootstrapSession();
        });
      },
      decodeBootstrap: applyBootstrapResult,
      commit: (next) => {
        const previous = stateRef.current;
        setState(next, previous.status === "authenticated" && next.status === "authenticated" &&
          previous.user.id === next.user.id);
      },
    });
  });

  // Stable across automatic renewal. Old page callbacks cannot borrow a token
  // or capture a fresh lease after a different session has been committed.
  const captureAccess = useMemo(() => (presentedToken: string) =>
    sessionRevisionRef.current === sessionRevision
      ? accessRecovery.capture(presentedToken) : null,
  [accessRecovery, sessionRevision]);
  const getCurrentAccessToken = useMemo(() => () => {
    const current = stateRef.current;
    return sessionRevisionRef.current === sessionRevision && recoveryLifecycle.current.active &&
      !remoteRecoveryPending.current && current.status === "authenticated" ? current.session.accessToken : "";
  }, [sessionRevision]);

  // Restore the existing session after a full page reload.
  // The shared promise prevents duplicate requests during
  // React Strict Mode effect replay.
  useEffect(() => {
    if (pathname === "/auth/verify" || state.status !== "initializing") {
      return;
    }

    let active = true;

    const generation = operationRef.current.generation;

    const pending = bootstrapRequestRef.current ?? withAuthLock(bootstrapSession);

    bootstrapRequestRef.current = pending;

    void pending
      .then((result) => {
        if (!active || operationRef.current.generation !== generation) {
          return;
        }

        setState((current) => {
          if (current.status !== "initializing") {
            return current;
          }

          return applyBootstrapResult(result);
        });
      })
      .catch(() => {
        if (!active || operationRef.current.generation !== generation) {
          return;
        }

        setState((current) => {
          if (current.status !== "initializing") {
            return current;
          }

          return temporarilyUnavailableState(
            "Session restoration failed. Please retry."
          );
        });
      });

    return () => {
      active = false;
    };
  }, [pathname, state.status]);

  // A cross-tab event is only a notification. Never trust a user identity or
  // token from BroadcastChannel: obtain the current cookie-backed identity
  // from the server while holding the same lock as refresh and logout.
  useEffect(() => {
    if (verificationPath) return;
    let mounted = true;
    const unsubscribe = subscribeAuthChanges(() => {
      const sequence = ++remoteNotificationSequence.current;
      remoteRecoveryPending.current = true;
      const generation = operationRef.current.generation;
      void withAuthLock(bootstrapSession).then((result) => {
        if (!mounted || sequence !== remoteNotificationSequence.current ||
            generation !== operationRef.current.generation ||
            operationRef.current.pending !== null) return;
        remoteRecoveryPending.current = false;
        // A failed recheck does not prove logout, but cannot authorize a stale
        // principal either. Require explicit restoration in that case.
        setState(result.ok ? preserveConfirmedRefreshNotice(stateRef.current, applyBootstrapResult(result))
          : result.status === 401 && result.failureKind === "AUTHENTICATION"
            ? anonymousState("Session ended in another tab.")
            : temporarilyUnavailableState(result.message));
      }).catch(() => {
        if (!mounted || sequence !== remoteNotificationSequence.current ||
            generation !== operationRef.current.generation || operationRef.current.pending !== null) return;
        remoteRecoveryPending.current = false;
        setState(temporarilyUnavailableState("Session restoration failed. Please retry."));
      }).finally(() => {
        if (mounted && sequence === remoteNotificationSequence.current) {
          remoteRecoveryPending.current = false;
        }
      });
    });
    return () => {
      mounted = false;
      if (remoteRecoveryPending.current) {
        remoteNotificationSequence.current += 1;
        remoteRecoveryPending.current = false;
      }
      unsubscribe();
    };
  }, [verificationPath, setState]);

  // Retry only the bootstrap operation.
  // No refresh-token rotation is performed here.
  function retryBootstrap() {
    operationRef.current = {
      generation: operationRef.current.generation + 1,
      pending: null,
    };

    bootstrapRequestRef.current = null;

    setPendingOperation(null);
    setState(initializingState());
  }

  // Invalidate older session operations when login completes.
  async function handleAuth(result: ApiResult<AuthData>) {
    operationRef.current = {
      generation: operationRef.current.generation + 1,
      pending: null,
    };

    setPendingOperation(null);
    setState(applyAuthResult(result));

    return result;
  }

  // Registration acknowledgment must not establish a session.
  async function handleRegister(payload: RegisterPayload) {
    return register(payload);
  }

  async function handleLogin(payload: LoginPayload) {
    return withAuthLock(async () => {
      const result = await login(payload);
      await handleAuth(result);
      if (result.ok) announceAuthChange();
      return result;
    });
  }

  async function refresh() {
    return refreshActiveSession(
      {
        getState: () => stateRef.current,
        getOperation: () => operationRef.current,
        setOperation: (operation) => { operationRef.current = operation; },
        setPendingOperation,
        setState,
      },
      {
        refreshSession: async () => {
          const current = stateRef.current;
          if (current.status !== "authenticated") {
            return { ok: false, status: 401, message: "No active session." };
          }
          return withProtectedAuthLock(async () => {
            const result = await refreshWithCurrentProof(
              current.user.id,
              bootstrapSession,
              refreshSession,
            );
            if (result.ok) announceAuthChange();
            return result;
          });
        },
      },
    );
  }

  async function signOut(allSessions = false) {
    return logoutActiveSession(
      {
        getState: () => stateRef.current,
        getOperation: () => operationRef.current,
        setOperation: (operation) => { operationRef.current = operation; },
        setPendingOperation,
        setState,
      },
      {
        logout: async (payload) => {
          const current = stateRef.current;
          if (current.status !== "authenticated") {
            return { ok: false, status: 401, message: "No active session." };
          }
          return withProtectedAuthLock(async () => {
            const result = await logoutWithCurrentProof(
              current.user.id,
              payload,
              bootstrapSession,
              logout,
            );
            if (result.ok) announceAuthChange();
            return result;
          });
        },
      },
      allSessions,
    );
  }

  const value = useMemo<AuthContextValue>(
    () => ({
      state,

      accessToken:
        state.status === "authenticated" ? state.session.accessToken : "",

      principalId: state.status === "authenticated" ? state.user.id : "",

      pendingOperation,

      captureAccess,
      getCurrentAccessToken,

      refresh,

      signOut,
    }),
    [captureAccess, getCurrentAccessToken, pendingOperation, state]
  );

  // Email verification has its own authentication flow.
  if (pathname === "/auth/verify") {
    return <>{children}</>;
  }

  // Do not display the login form until bootstrap completes.
  if (state.status === "initializing") {
    return (
      <main role="status" aria-live="polite" tabIndex={-1} data-oi-session-target data-oi-focus-anchor>
        <p>{t("Restoring your session...")}</p>
      </main>
    );
  }

  // A temporary server or network failure does not
  // prove that the existing session has expired.
  if (state.status === "temporarily_unavailable") {
    return (
      <main>
        <p role="alert">{m(state.message)}</p>

        <button type="button" data-oi-session-target onClick={retryBootstrap}>
          {t("Retry session restoration")}
        </button>
      </main>
    );
  }

  // The server has confirmed that no valid session exists.
  if (state.status === "anonymous") {
    return (
      <AuthForm
        message={state.message}
        onLogin={handleLogin}
        onRegister={handleRegister}
      />
    );
  }

  // Authenticated users can access the application.
  return (
    <AuthContext.Provider key={sessionRevision} value={value}>
      <ApplicationShell
        accountEmail={state.user.email}
        sessionMessage={state.message}
        pendingOperation={pendingOperation}
        refresh={refresh}
        signOut={() => signOut(false)}
      >
        {children}
      </ApplicationShell>
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);

  if (context === null) {
    throw new Error("useAuth must be used inside AuthShell");
  }

  return context;
}
