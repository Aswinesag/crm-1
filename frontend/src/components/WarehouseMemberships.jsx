import React, { useEffect, useState } from 'react';
import axiosInstance from '../api/axiosInstance.jsx';

// Shown only to administrators with both workbook grants; the server repeats
// every permission and resource-scope check independently.
export default function WarehouseMemberships({ warehouse, onClose }) {
  const [members, setMembers] = useState([]);
  const [users, setUsers] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState('');

  const load = async () => {
    const [memberResponse, userResponse] = await Promise.all([
      axiosInstance.get(`/warehouses/${warehouse._id}/members`), axiosInstance.get('/users'),
    ]);
    setMembers(memberResponse.data.data || []); setUsers(userResponse.data.data || []);
  };
  useEffect(() => { let active = true; Promise.all([axiosInstance.get(`/warehouses/${warehouse._id}/members`), axiosInstance.get('/users')]).then(([m, u]) => { if (active) { setMembers(m.data.data || []); setUsers(u.data.data || []); } }).catch(() => { if (active) setError('Unable to load warehouse assignments.'); }); return () => { active = false; }; }, [warehouse._id]);
  const change = async (userId, grant) => {
    if (!userId || busy) return;
    setBusy(true); setError('');
    try {
      const url = `/warehouses/${warehouse._id}/members/${userId}`;
      if (grant) await axiosInstance.put(url, {}); else await axiosInstance.delete(url);
      setSelected(''); await load();
    } catch (err) { setError(err.response?.data?.message || 'Unable to update assignment.'); }
    finally { setBusy(false); }
  };
  return <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label={`Warehouse access for ${warehouse.warehouseName}`}>
    <div className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl">
      <h2 className="text-lg font-semibold">Warehouse access: {warehouse.warehouseName}</h2>
      <p className="mt-1 text-sm text-gray-600">Changes sign the affected user out. Only explicitly assigned warehouses are visible to scoped users.</p>
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      <ul className="my-4 space-y-2">{members.length ? members.map((id) => <li key={id} className="flex items-center justify-between gap-2"><span>{users.find((u) => u._id === id)?.name || `Unavailable user (${id})`}</span><button type="button" disabled={busy} onClick={() => change(id, false)} className="rounded border px-3 py-1 text-red-700">Remove</button></li>) : <li className="text-sm text-gray-500">No explicit assignments.</li>}</ul>
      <div className="flex gap-2"><select aria-label="User to assign" value={selected} onChange={(event) => setSelected(event.target.value)} className="min-w-0 flex-1 rounded border p-2"><option value="">Choose an active user</option>{users.filter((u) => u.isWork === true && !members.includes(u._id)).map((u) => <option key={u._id} value={u._id}>{u.name}</option>)}</select><button type="button" disabled={!selected || busy} onClick={() => change(selected, true)} className="rounded bg-orange-600 px-3 py-2 text-white disabled:opacity-50">Assign</button></div>
      <div className="mt-5 text-right"><button type="button" onClick={onClose} className="rounded border px-4 py-2">Close</button></div>
    </div>
  </div>;
}
