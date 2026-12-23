import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axiosInstance from '../api/axiosInstance.jsx';
import { createMatrixLoader } from '../permissions/matrixLoader.js';
import MatrixTable from '../permissions/MatrixTable.jsx';
import { usePermissions } from '../permissions/usePermissions.js';

export default function PermissionManagement() {
  const [matrix, setMatrix] = useState(null);
  const [status, setStatus] = useState('loading');
  const [roleKey, setRoleKey] = useState('');
  const [search, setSearch] = useState('');
  const [pending, setPending] = useState({});
  const [history, setHistory] = useState([]);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPages, setHistoryPages] = useState(1);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const { can, snapshot, refresh } = usePermissions();
  const loaderRef = useRef(null);
  useEffect(() => {
    const loader = createMatrixLoader(() => axiosInstance.get('/auth/permissions/matrix'), (result) => {
      if (result.matrix) { setMatrix(result.matrix); setRoleKey((current) => current || result.matrix.roles[0].key); setPending({}); }
      setStatus(result.status);
    });
    loaderRef.current = loader;
    void loader.load();
    return () => { loader.dispose(); loaderRef.current = null; };
  }, []);
  const canEdit = can('role_permission_settings', 'edit') && ['admin', 'super_admin'].includes(snapshot?.role?.key) && (roleKey !== 'super_admin' || snapshot?.role?.key === 'super_admin');
  const reloadHistory = useCallback(async () => { try { const { data } = await axiosInstance.get('/auth/permissions/config/audit', { params: { page: historyPage } }); setHistory(data.data); setHistoryPages(data.totalPages); } catch { setMessage('Unable to load permission history.'); } }, [historyPage]);
  useEffect(() => { if (status === 'ready') void reloadHistory(); }, [status, reloadHistory]);
  const toggle = (moduleKey, actionKey, value) => setPending((old) => { const key = `${moduleKey}:${actionKey}`; const next = { ...old }; if (matrix.decisions.get(`${roleKey}:${moduleKey}`)?.[actionKey] === value) delete next[key]; else next[key] = value; return next; });
  const submit = async (operation, payload) => {
    if (!canEdit || busy || !window.confirm(operation === 'update' ? `Save ${Object.keys(pending).length} permission changes?` : `Confirm permission ${operation}?`)) return;
    setBusy(true); setMessage('');
    try {
      await axiosInstance.post(`/auth/permissions/config/${operation}`, { expectedVersion: matrix.configurationVersion, ...payload });
      setMessage('Permission configuration saved.'); setPending({}); await refresh(); await loaderRef.current?.load(); await reloadHistory();
    } catch (error) { setMessage(error.response?.status === 409 ? 'Configuration changed or a recovery safeguard blocked this change. Reload and review.' : error.response?.data?.message || 'Unable to save permission configuration.'); }
    finally { setBusy(false); }
  };
  const modules = useMemo(() => matrix?.modules.filter((item) => item.displayName.toLowerCase().includes(search.trim().toLowerCase())) || [], [matrix, search]);
  if (status === 'loading') return <p role="status">Loading permission matrix…</p>;
  if (status === 'denied') return <p role="alert">Access denied.</p>;
  if (status !== 'ready') return <div role="alert">Permission matrix is unavailable. <button type="button" onClick={() => loaderRef.current?.load()} className="underline">Retry</button></div>;
  return <section className="space-y-4">
    <h1 className="text-2xl font-semibold">Role permissions</h1>
    <p className="text-gray-600">Effective permissions. An asterisk marks a workbook override; version {matrix.configurationVersion}.</p>
    <div className="flex flex-wrap gap-3">
      <label>Role <select className="border rounded p-2" value={roleKey} onChange={(event) => { if (Object.keys(pending).length && !window.confirm('Discard unsaved changes?')) return; setPending({}); setRoleKey(event.target.value); }}>{matrix.roles.map((role) => <option value={role.key} key={role.key}>{role.displayName}</option>)}</select></label>
      <label>Module <input className="border rounded p-2" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search modules" /></label>
    </div>
    <MatrixTable matrix={matrix} roleKey={roleKey} modules={modules} editable={canEdit && !busy} pending={pending} onToggle={toggle} />
    {Object.keys(pending).length > 0 && <div className="rounded border bg-white p-4"><h2 className="font-semibold">Pending changes</h2><ul>{Object.entries(pending).map(([key, value]) => <li key={key}>{key}: {value ? 'Enable' : 'Disable'}</li>)}</ul><button type="button" disabled={busy} className="mr-3 underline" onClick={() => submit('update', { roleKey, changes: Object.entries(pending).map(([key, value]) => { const [moduleKey, actionKey] = key.split(':'); return { moduleKey, actionKey, value }; }) })}>Save changes</button><button type="button" disabled={busy} className="underline" onClick={() => setPending({})}>Discard</button></div>}
    {canEdit && <button type="button" disabled={busy} className="underline" onClick={() => submit('reset', { roleKey })}>Reset selected role to workbook</button>}
    <div className="rounded border bg-white p-4"><h2 className="font-semibold">Permission history</h2>{history.length === 0 ? <p>No changes recorded.</p> : <ul>{history.map((entry) => <li key={entry._id} className="border-t py-2">Version {entry._id} · {entry.operation} · {new Date(entry.createdAt).toLocaleString()} · Actor {entry.actor} · {(entry.changes || []).length} changes {canEdit && <button className="underline" type="button" disabled={busy} onClick={() => submit('rollback', { rollbackVersion: entry._id })}>Restore</button>}<ul>{(entry.changes || []).map((change) => <li key={`${change.roleKey}:${change.moduleKey}:${change.actionKey}`}>{change.roleKey} / {change.moduleKey} / {change.actionKey}: {String(change.previousValue)} → {String(change.newValue)}</li>)}</ul></li>)}</ul>}<div className="flex gap-3"><button type="button" disabled={historyPage <= 1 || busy} onClick={() => setHistoryPage((value) => value - 1)}>Previous</button><span>Page {historyPage} of {historyPages}</span><button type="button" disabled={historyPage >= historyPages || busy} onClick={() => setHistoryPage((value) => value + 1)}>Next</button></div>{canEdit && <button className="underline" type="button" disabled={busy} onClick={() => submit('rollback', { rollbackVersion: 0 })}>Restore original workbook version</button>}</div>
    {message && <p role="status">{message} <button type="button" className="underline" disabled={busy} onClick={() => { setPending({}); void loaderRef.current?.load(); }}>Reload latest</button></p>}
  </section>;
}
