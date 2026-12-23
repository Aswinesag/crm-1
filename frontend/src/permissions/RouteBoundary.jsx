import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { usePermissions } from './usePermissions.js';
import { inventoryScopeVisible, routeVisible } from './routePermissions.js';

export default function RouteBoundary({ children }) {
  const { status, can, refresh, signOut, snapshot } = usePermissions();
  const { pathname } = useLocation();
  if (status === 'signed-out') return <Navigate to="/login" replace />;
  if (status === 'loading') return <p role="status">Loading permissions…</p>;
  if (status !== 'ready') return <div role="alert">Permissions are unavailable. <button type="button" onClick={() => refresh()} className="underline">Retry</button>{signOut && <> {' '}<button type="button" onClick={signOut} className="underline">Sign out</button></>}</div>;
  if (!inventoryScopeVisible(pathname, snapshot?.inventoryScope) || !routeVisible(pathname, can, snapshot?.accessProfile || 'established')) return <div role="alert"><h1 className="text-xl font-semibold">Access denied</h1><p>You do not have access to this page, or its permission mapping is not yet approved.</p></div>;
  return children;
}
