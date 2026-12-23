import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import axiosInstance from '../api/axiosInstance.jsx';
import { getLogout } from '../redux/userSlice.jsx';
import { disconnectSocket } from '../api/socketIO.jsx';
import { hasPermission, parseSnapshot } from './permissionModel.js';
import { isCurrentSessionFailure } from '../api/sessionRecovery.js';
import { PermissionContext } from './usePermissions.js';

export function PermissionProvider({ children }) {
  const user = useSelector((state) => state.users.currentUser);
  const userId = user?._id;
  const sessionToken = localStorage.getItem('token');
  const dispatch = useDispatch();
  const [state, setState] = useState({ status: 'loading', snapshot: null });
  const generation = useRef(0);
  const clearSession = useCallback(() => {
    generation.current += 1; disconnectSocket(); localStorage.removeItem('token'); dispatch(getLogout());
    setState({ status: 'signed-out', snapshot: null, userId: null, token: null });
  }, [dispatch]);
  const signOut = useCallback(async () => {
    const token = localStorage.getItem('token');
    try { await axiosInstance.post('/auth/logout', {}, { timeout: 5000 }); }
    catch { /* An unavailable service must not prevent local sign-out. */ }
    finally { if (localStorage.getItem('token') === token) clearSession(); }
  }, [clearSession]);
  const refresh = useCallback(async ({ background = false } = {}) => {
    const id = ++generation.current;
    if (!userId || !sessionToken) { setState({ status: 'signed-out', snapshot: null, userId: null, token: null }); if (userId) dispatch(getLogout()); return; }
    if (!background) setState({ status: 'loading', snapshot: null, userId, token: sessionToken });
    try {
      const { data } = await axiosInstance.get('/auth/permissions', { timeout: 10000 });
      const snapshot = parseSnapshot(data);
      if (id === generation.current && localStorage.getItem('token') === sessionToken) setState({ status: 'ready', snapshot, userId, token: sessionToken });
    } catch (error) {
      if (id !== generation.current || (localStorage.getItem('token') && localStorage.getItem('token') !== sessionToken)) return;
      const token = localStorage.getItem('token');
      if (isCurrentSessionFailure(error, token) || (error.response?.status === 401 && !token)) {
        disconnectSocket(); localStorage.removeItem('token'); dispatch(getLogout());
        setState({ status: 'expired', snapshot: null, userId, token: null });
      } else if (error.response?.status === 401) {
        return;
      } else setState({ status: 'unavailable', snapshot: null, userId, token: sessionToken });
    }
  }, [dispatch, userId, sessionToken]);
  useEffect(() => {
    refresh();
    if (!userId) return undefined;
    const onFocus = () => refresh({ background: true });
    const onExpired = clearSession;
    const onUnavailable = () => { generation.current += 1; setState({ status: 'unavailable', snapshot: null, userId, token: sessionToken }); };
    const onRecovered = () => refresh();
    window.addEventListener('focus', onFocus); window.addEventListener('crm-session-expired', onExpired);
    window.addEventListener('crm-authorization-unavailable', onUnavailable); window.addEventListener('crm-authorization-recovered', onRecovered);
    // Refresh even when a client has no active socket or misses an event.
    const timer = window.setInterval(() => refresh({ background: true }), 30000);
    return () => { generation.current += 1; window.clearInterval(timer); window.removeEventListener('focus', onFocus); window.removeEventListener('crm-session-expired', onExpired); window.removeEventListener('crm-authorization-unavailable', onUnavailable); window.removeEventListener('crm-authorization-recovered', onRecovered); };
  }, [refresh, userId, sessionToken, clearSession]);
  const current = state.userId === userId && state.token === sessionToken ? state : { status: userId ? 'loading' : 'signed-out', snapshot: null };
  const can = useCallback((moduleKey, actionKey) => state.userId === userId && state.token === sessionToken && state.status === 'ready' && hasPermission(state.snapshot, moduleKey, actionKey), [state, userId, sessionToken]);
  return <PermissionContext.Provider value={{ ...current, can, refresh, signOut }}>{children}</PermissionContext.Provider>;
}

