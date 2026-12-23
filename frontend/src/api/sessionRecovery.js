// An older request must never sign out a newer login.
export function isCurrentSessionFailure(error, currentToken) {
  const authorization = error?.config?.headers?.Authorization;
  return error?.response?.status === 401 && Boolean(currentToken)
    && authorization === `Bearer ${currentToken}`;
}

export function recoveryOutcome(error, requestToken, currentToken) {
  if (!requestToken || requestToken !== currentToken) return 'stale';
  return isCurrentSessionFailure(error, currentToken) ? 'expired' : 'retry';
}
