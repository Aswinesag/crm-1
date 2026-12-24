import React, { useEffect, useRef, useState } from 'react';
import axiosInstance from '../api/axiosInstance.jsx';
import { usePermissions } from '../permissions/usePermissions.js';
import { assignmentTypes as types, assignmentTypeLabel as typeLabel, assignmentItemLabel as label, canReviewAssignment, assignmentOwner } from './assignmentPresentation.js';

export default function WarehouseItemAssignments({ warehouse, onClose }) {
  const { can, snapshot } = usePermissions();
  const token = localStorage.getItem('token');
  const canManage = can('warehouse_store', 'view') && can('warehouse_store', 'assign') && can('products', 'view') && can('products', 'assign') && can('product_categories', 'view');
  const owner = assignmentOwner(token, snapshot, canManage);
  const ownerRef = useRef(owner); ownerRef.current = owner;
  const [rows, setRows] = useState([]), [items, setItems] = useState([]), [type, setType] = useState('Product'), [item, setItem] = useState('');
  const [page, setPage] = useState(1), [pages, setPages] = useState(1), [itemPage, setItemPage] = useState(1), [itemPages, setItemPages] = useState(1);
  const [source, setSource] = useState('balances'), [cursors, setCursors] = useState([null]), [nextCursor, setNextCursor] = useState(null), [reviewRows, setReviewRows] = useState([]), [candidate, setCandidate] = useState(null);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [loading, setLoading] = useState(true), [reviewLoading, setReviewLoading] = useState(false), [reload, setReload] = useState(0), [dataOwner, setDataOwner] = useState(null);
  const base = `/warehouses/${warehouse._id}/items`;
  const cursor = cursors[cursors.length - 1];

  useEffect(() => { setRows([]); setItems([]); setReviewRows([]); setDataOwner(null); setCandidate(null); setItem(''); setCursors([null]); setPage(1); setItemPage(1); setError(''); setNotice(''); setBusy(false); }, [owner]);
  useEffect(() => {
    if (!owner) return undefined;
    let active = true; setLoading(true); setError('');
    axiosInstance.get(base, { params: { page, limit: 25 } }).then(({ data }) => { if (active && ownerRef.current === owner) { setRows(data.data || []); setPages(data.totalPages || 1); setDataOwner(owner); } }).catch((err) => { if (active && ownerRef.current === owner) setError(err.response?.data?.message || 'Unable to load item assignments.'); }).finally(() => { if (active && ownerRef.current === owner) setLoading(false); });
    return () => { active = false; };
  }, [base, page, owner, reload]);
  useEffect(() => {
    if (!owner) return undefined;
    let active = true; const selected = types.find((value) => value.key === type);
    axiosInstance.get(`/${selected.path}`, { params: { status: 'Active', page: itemPage, limit: 100 } }).then(({ data }) => { if (active && ownerRef.current === owner) { setItems(data.data || []); setItemPages(data.totalPages || 1); setItem(''); } }).catch((err) => { if (active && ownerRef.current === owner) { setItems([]); setError(err.response?.data?.message || 'Unable to load items.'); } });
    return () => { active = false; };
  }, [type, itemPage, owner]);
  useEffect(() => {
    if (!owner) return undefined;
    let active = true; setReviewLoading(true);
    axiosInstance.get(`${base}/reconciliation`, { params: { source, ...(cursor ? { cursor } : {}), limit: 20 } }).then(({ data }) => { if (active && ownerRef.current === owner) { setReviewRows(data.data || []); setNextCursor(data.nextCursor || null); setDataOwner(owner); } }).catch((err) => { if (active && ownerRef.current === owner) { setReviewRows([]); setNextCursor(null); setError(err.response?.data?.message || 'Unable to load reconciliation.'); } }).finally(() => { if (active && ownerRef.current === owner) setReviewLoading(false); });
    return () => { active = false; };
  }, [base, source, cursor, owner, reload]);

  const change = async (action, row) => {
    if (!owner || ownerRef.current !== owner || !canManage || busy || (action === 'create' && !item) || (action === 'review' && !canReviewAssignment(row))) return;
    setBusy(true); setError(''); setNotice('');
    try {
      if (action === 'create') await axiosInstance.post(base, { itemType: type, item });
      else if (action === 'review') await axiosInstance.post(base, { itemType: row.itemType, item: row.item._id });
      else await axiosInstance.patch(`${base}/${row.itemType}/${row.item}/${action}`, {});
      if (ownerRef.current !== owner || localStorage.getItem('token') !== token) return;
      setItem(''); setCandidate(null); setNotice(action === 'deactivate' ? 'Assignment deactivated.' : action === 'reactivate' ? 'Assignment reactivated.' : 'Assignment created.'); setReload((value) => value + 1);
    } catch (err) { if (ownerRef.current === owner) setError(err.response?.data?.message || 'Unable to update item assignment.'); }
    finally { if (ownerRef.current === owner) setBusy(false); }
  };
  const visible = owner && dataOwner === owner;
  return <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label={`Item assignments for ${warehouse.warehouseName}`}><div className="max-h-[90vh] w-full max-w-2xl overflow-auto rounded-xl bg-white p-6 shadow-xl">
    <h2 className="text-lg font-semibold">Item assignments: {warehouse.warehouseName}</h2><p className="mt-1 text-sm text-gray-600">Assignments do not create stock or change historical balances.</p>
    {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}{notice && <p role="status" className="mt-3 text-sm text-green-700">{notice}</p>}
    <ul className="my-4 space-y-2">{loading || !visible ? <li>Loading assignments…</li> : rows.length ? rows.map((row) => <li key={row._id} className="flex flex-wrap items-center justify-between gap-2 text-sm"><span>{typeLabel(row.itemType)}: {label(row.itemInfo)} ({row.item}) — {row.status}</span><button type="button" disabled={busy || !canManage} onClick={() => change(row.status === 'Active' ? 'deactivate' : 'reactivate', row)} className="rounded border px-3 py-1">{row.status === 'Active' ? 'Deactivate' : 'Reactivate'}</button></li>) : <li className="text-sm text-gray-500">No assignments on this page.</li>}</ul>
    <div className="flex gap-3 text-sm"><button type="button" disabled={loading || page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button><span>Page {page} of {pages}</span><button type="button" disabled={loading || page >= pages} onClick={() => setPage((value) => value + 1)}>Next</button></div>
    <div className="mt-4 flex flex-wrap gap-2"><select aria-label="Item type" value={type} onChange={(event) => { setType(event.target.value); setItemPage(1); }} className="rounded border p-2">{types.map((value) => <option value={value.key} key={value.key}>{value.label}</option>)}</select><select aria-label="Item to assign" value={item} onChange={(event) => setItem(event.target.value)} className="min-w-0 flex-1 rounded border p-2"><option value="">Choose an active item</option>{visible && items.map((value) => <option key={value._id} value={value._id}>{label(value)}</option>)}</select><button type="button" disabled={!item || busy || !canManage} onClick={() => change('create')} className="rounded bg-orange-600 px-3 py-2 text-white disabled:opacity-50">Assign</button></div>
    {itemPages > 1 && <div className="mt-2 flex gap-3 text-sm"><button type="button" disabled={itemPage <= 1} onClick={() => setItemPage((value) => value - 1)}>Previous items</button><span>Page {itemPage} of {itemPages}</span><button type="button" disabled={itemPage >= itemPages} onClick={() => setItemPage((value) => value + 1)}>Next items</button></div>}
    <section className="mt-6 border-t pt-4"><h3 className="font-semibold">Historical reconciliation</h3><p className="text-sm text-gray-600">Review source records. A historical balance is not proof of assignment.</p><label className="mt-2 block text-sm">Records to review <select value={source} onChange={(event) => { setSource(event.target.value); setCursors([null]); setCandidate(null); }} className="ml-2 rounded border p-1"><option value="balances">Balances</option><option value="assignments">Assignments</option></select></label>
      {reviewLoading || !visible ? <p>Loading reconciliation…</p> : <ul className="my-3 space-y-2">{reviewRows.length ? reviewRows.map((row) => <li className="rounded border p-2 text-sm" key={`${row.source}:${row.recordId}`}><div>{typeLabel(row.itemType)}: {label(row.item)} ({row.item?._id || 'invalid item'})</div><div>Record {row.recordId}; assignment: {row.assignmentStatus || 'none or needs review'}{row.quantity !== null && `; balance: ${row.quantity}`}</div><div>{row.flags.length ? row.flags.join(', ').replaceAll('_', ' ') : 'No flagged issue in this record'}</div>{row.hasHistoricalTransaction && <div>Historical transaction exists.</div>}{canReviewAssignment(row) && canManage && <button type="button" className="mt-1 rounded border px-2 py-1" onClick={() => setCandidate(row)}>Review and assign</button>}</li>) : <li>No source records on this page.</li>}</ul>}
      <div className="flex gap-3 text-sm"><button type="button" disabled={reviewLoading || cursors.length <= 1} onClick={() => { setCursors((values) => values.slice(0, -1)); setCandidate(null); }}>Previous records</button><button type="button" disabled={reviewLoading || !nextCursor} onClick={() => { setCursors((values) => [...values, nextCursor]); setCandidate(null); }}>Next records</button></div>
      {candidate && visible && <div className="mt-3 rounded border border-amber-400 p-3 text-sm"><p>Confirm the relationship is legitimate: {warehouse.warehouseName} / {typeLabel(candidate.itemType)} / {label(candidate.item)} ({candidate.item._id}).</p><button type="button" disabled={busy || !canManage} onClick={() => change('review', candidate)} className="mr-3 mt-2 rounded bg-orange-600 px-3 py-2 text-white disabled:opacity-50">Confirm assignment</button><button type="button" onClick={() => setCandidate(null)}>Cancel</button></div>}
    </section><div className="mt-5 text-right"><button type="button" onClick={onClose} className="rounded border px-4 py-2">Close</button></div>
  </div></div>;
}
