import { isCurrentSessionFailure } from './sessionRecovery.js';

// Socket middleware may reject valid sessions while the registry/database is
// unavailable. Block permission-dependent UI and verify via HTTP before
// treating a socket failure as a revoked session.
export function createSocketRecovery({ connection, isCurrent, getToken, verify, notify, schedule = setTimeout, cancel = clearTimeout }) {
  let checking = false;
  let recovering = false;
  let timer;
  let disposed = false;
  const retry = () => {
    if (disposed || !isCurrent() || timer !== undefined) return;
    timer = schedule(() => { timer = undefined; void check(); }, 2000);
  };
  const check = async () => {
    const token = getToken();
    if (disposed || !isCurrent() || !token || checking) return;
    if (timer !== undefined) { cancel(timer); timer = undefined; }
    checking = true;
    if (!recovering) { recovering = true; notify('crm-authorization-unavailable'); }
    try {
      await verify();
      if (disposed || !isCurrent() || getToken() !== token) return;
      recovering = false;
      notify('crm-authorization-recovered');
      timer = schedule(() => { timer = undefined; if (!disposed && isCurrent() && getToken() === token) connection.connect(); }, 2000);
    } catch (error) {
      if (disposed || !isCurrent() || getToken() !== token) return;
      // Axios broadcasts expiration for a current-session 401. Other failures
      // retain the token and retry, without granting access meanwhile.
      if (!isCurrentSessionFailure(error, token)) retry();
    } finally { checking = false; }
  };
  return {
    check,
    dispose() { disposed = true; if (timer !== undefined) cancel(timer); timer = undefined; },
  };
}
