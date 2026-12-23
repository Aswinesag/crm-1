import { useCallback, useEffect, useRef, useState } from "react";
import { useSelector } from 'react-redux';
import { useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import { createPR, getAllPRs, updatePRStatus } from "../../services/purchaseRequisitionService";
import PRStatsCards from "../../components/PurchaseRequisition/PRStatsCards";
import PRTable from "../../components/PurchaseRequisition/PRTable";
import { usePermissions } from "../../permissions/usePermissions.js";
import CreatePurchaseRequisitionModal from "./CreatePurchaseRequisitionModal";
const PurchaseRequisitionPage = () => {
  const { can, snapshot } = usePermissions();
  const userId = useSelector((state) => state.users.currentUser?._id);
  const navigate = useNavigate(); const generation = useRef(0);
  const [prs, setPrs] = useState([]); const [owner, setOwner] = useState(userId); const [open, setOpen] = useState(false);
  const companyScope = ['admin', 'super_admin'].includes(snapshot?.role?.key);
  const load = useCallback(async () => {
    const current = generation.current;
    try { const result = await getAllPRs(); if (generation.current === current) setPrs(result.data || []); }
    catch (error) { if (generation.current === current) { setPrs([]); toast.error(error.response?.data?.message || 'Could not load requisitions'); } }
  }, []);
  useEffect(() => { const counter = generation; counter.current++; setOwner(userId); setPrs([]); setOpen(false); if (userId) void load(); return () => { counter.current++; }; }, [load, userId]);
  const create = async (data) => { if (!companyScope || !can('purchase_requests', 'create') || !can('purchase_requests', 'submit')) return; try { await createPR(data); toast.success('Purchase Requisition created'); setOpen(false); await load(); } catch (error) { toast.error(error.response?.data?.message || 'Could not create requisition'); } };
  const status = async (id, value) => { if (!companyScope || !can('purchase_requests', 'approve')) return; try { await updatePRStatus(id, value); await load(); } catch (error) { toast.error(error.response?.data?.message || 'Status update failed'); } };
  const visible = owner === userId ? prs : [];
  return <div className="p-6 space-y-6"><div className="flex justify-between"><div><h1 className="text-2xl font-bold">Purchase Requisitions</h1><p className="text-sm opacity-70">{companyScope ? 'Canonical Product, Raw Material, and Component sourcing requests' : 'Read-only requests created by your account; legacy records are unavailable.'}</p></div>{companyScope && can('purchase_requests', 'create') && can('purchase_requests', 'submit') && <button className="btn btn-primary" onClick={() => setOpen(true)}>New PR</button>}</div><PRStatsCards prs={visible}/><PRTable prs={visible} allowActions={companyScope} onStatus={status} onRFQ={(id) => { if (companyScope && can('purchase_requests', 'create')) navigate(`/procurement/rfq/create?purchaseRequisition=${id}`); }}/>{companyScope && <CreatePurchaseRequisitionModal open={open} onClose={() => setOpen(false)} onSubmit={create}/>}</div>;
};
export default PurchaseRequisitionPage;
