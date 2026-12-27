export type PortfolioLoadGuardState = {
  generation: number;
  accessToken: string;
};

export type PortfolioLoadAttempt = {
  generation: number;
  accessToken: string;
};

export function startPortfolioLoad(
  current: PortfolioLoadGuardState,
  accessToken: string,
): { state: PortfolioLoadGuardState; attempt: PortfolioLoadAttempt } {
  const generation = current.generation + 1;
  return {
    state: { generation, accessToken },
    attempt: { generation, accessToken },
  };
}

export function shouldCommitPortfolioLoad(current: PortfolioLoadGuardState, attempt: PortfolioLoadAttempt) {
  return current.generation === attempt.generation && current.accessToken === attempt.accessToken;
}

// A flight is local to one mounted reader, never a shared response cache.
export type PortfolioReadIdentity = {
  principalId: string;
  portfolioId: string;
  accessToken: string;
  sessionOwner: object;
};

export type PortfolioReadFlight = {
  identity: PortfolioReadIdentity;
  controller: AbortController;
  promise: Promise<void>;
};

export function startPortfolioReadFlight(
  slot: { current: PortfolioReadFlight | null },
  identity: PortfolioReadIdentity,
  reuse: boolean,
  start: (controller: AbortController) => Promise<void>,
): PortfolioReadFlight {
  const active = slot.current;
  if (reuse && active && !active.controller.signal.aborted &&
      active.identity.principalId === identity.principalId &&
      active.identity.portfolioId === identity.portfolioId &&
      active.identity.accessToken === identity.accessToken &&
      active.identity.sessionOwner === identity.sessionOwner) {
    return active;
  }
  active?.controller.abort();
  const controller = new AbortController();
  // Publish the flight before dispatch, including synchronous repeated clicks.
  const flight: PortfolioReadFlight = {
    identity,
    controller,
    promise: Promise.resolve().then(() => {
      if (!controller.signal.aborted) return start(controller);
    }).finally(() => {
      // An old completion must never clear the replacement flight.
      if (slot.current === flight) slot.current = null;
    }),
  };
  slot.current = flight;
  return flight;
}
