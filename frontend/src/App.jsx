import React, { useState, useEffect } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { useDispatch, useSelector } from "react-redux";
import { Toaster } from "react-hot-toast";

import Login from "./components/Login.jsx";
import ForgotPassword from "./components/ForgotPassword.jsx";
import ResetPassword from "./components/ResetPassword.jsx";
import Layout from "./components/Layout.jsx";

import Profile from "./pages/Profile.jsx";
import Users from "./pages/Users.jsx";
import CreateUser from "./pages/CreateUser.jsx";
import Dashboard from "./pages/Dashboard.jsx";
import Leads from "./pages/Leads.jsx";
import Opportunies from "./pages/Opportunities.jsx";
import Enquiry from "./pages/Enquiry.jsx";
import Quotation from "./pages/Quotation.jsx";
import Converted from "./pages/Converted.jsx";
import FollowUp from "./pages/FollowUp.jsx";
import Account from "./pages/Account.jsx";
import Report from "./pages/Report.jsx";
import Trash from "./pages/Trash.jsx";
import Calendar from "./pages/Calendar.jsx";
import FollowUpView from "./pages/FollowUpView.jsx";
import QuotationView from "./pages/QuotationView.jsx";
import ConvertedView from "./pages/ConvertedView.jsx";
import EnquiryView from "./pages/EnquiryView.jsx";
import ActivityLogs from "./pages/ActivityLogs.jsx";
import LeadsHistory from "./pages/LeadsHistory.jsx";
import LeadsView from "./pages/LeadsView.jsx";
import OpportunityView from "./pages/OpportunityView.jsx";
import CreateLead from "./pages/CreateLead.jsx";
import UserDetails from "./pages/UserDetails.jsx";
import HistoryDetails from "./pages/HistoryDetails.jsx";
import AddQuotation from "./pages/AddQuotation.jsx";
import AccountView from "./pages/AccountView.jsx";
import NotFound from "./pages/NotFound.jsx";
import Delivery from "./pages/Delivery.jsx"; // ✅ ADDED

import { getLogout, postLogin } from "./redux/userSlice.jsx";
import axiosInstance from "./api/axiosInstance.jsx";
import { recoveryOutcome } from "./api/sessionRecovery.js";
import { usePermissions } from "./permissions/usePermissions.js";
import { initSocket, disconnectSocket } from "./api/socketIO.jsx";
import { registerSocketListeners } from "./api/socketListeners.jsx";

import ProtectedRoute from "./components/ProtectedRoute.jsx";
import PermissionManagement from "./pages/PermissionManagement.jsx";
import EditEmployee from "./pages/EditEmployee.jsx";
import DetailsExample from "./pages/DetailsExample.jsx";
import DeliveryView from "./pages/DeliveryView";
import Ticket from "./pages/Ticket.jsx";
import EditDelivery from "./pages/EditDelivery.jsx";
import ViewTickets from "./pages/ViewTickets";
import TicketDetails from "./pages/TicketDetails";
import LeadView from "./pages/LeadView";
import EditLead from "./pages/EditLead";
import PurchaseRequest from "./pages/PurchaseRequest";
import ERPDashboard from "./pages/ERP/ERPDashboard";
import PurchaseRequisitionPage from "./pages/PurchaseRequisition/PurchaseRequisitionPage";
import RFQList from "./pages/procurement/RFQList";
import CreateRFQ from "./pages/procurement/CreateRFQ";
import RFQDetails from "./pages/procurement/RFQDetails";
import PurchaseOrderList from "./pages/procurement/PurchaseOrderList";
import PurchaseOrderDetails from "./pages/procurement/PurchaseOrderDetails";
import GRNList from "./pages/procurement/GRNList";
import CreateGRN from "./pages/procurement/CreateGRN";
import GRNDetails from "./pages/procurement/GRNDetails";
import PurchaseBillList from "./pages/procurement/PurchaseBillList";
import CreatePurchaseBill from "./pages/procurement/CreatePurchaseBill";
import PurchaseBillDetails from "./pages/procurement/PurchaseBillDetails";
import InvoiceManagement from "./pages/BillingAndFinance/InvoiceManagement";
import CreditNotes from "./pages/BillingAndFinance/CreditNotes";
import DebitNotes from "./pages/BillingAndFinance/DebitNotes";
import CustomerPayments from "./pages/BillingAndFinance/CustomerPayments";
import Subscriptions from "./pages/BillingAndFinance/Subscriptions";
import SupplierPayments from "./pages/BillingAndFinance/SupplierPayments";
import SupplierPaymentDetails from "./pages/BillingAndFinance/SupplierPaymentDetails";
import AccountsPayable from "./pages/BillingAndFinance/AccountsPayable";
import AccountsPayableDetails from "./pages/BillingAndFinance/AccountsPayableDetails";
import Expenses from "./pages/BillingAndFinance/Expenses";
import CustomerLedger from "./pages/BillingAndFinance/CustomerLedger";
import SupplierLedger from "./pages/BillingAndFinance/SupplierLedger";
import CashBankManagement from "./pages/BillingAndFinance/CashBankManagement";
import GSTManagement from "./pages/BillingAndFinance/GSTManagement";
import DispatchOrders from "./pages/DeliveryAndDispatch/DispatchOrders";
import PackingList from "./pages/DeliveryAndDispatch/PackingList";
import VehicleAllocation from "./pages/DeliveryAndDispatch/VehicleAllocation";
import ShipmentTracking from "./pages/DeliveryAndDispatch/ShipmentTracking";
import DeliveryChallan from "./pages/DeliveryAndDispatch/DeliveryChallan";
import DeliveryConfirmation from "./pages/DeliveryAndDispatch/DeliveryConfirmation";
import TransportersMaster from "./pages/DeliveryAndDispatch/TransportersMaster";
import Returns from "./pages/ReturnsAndReplacements/Returns";
import BOM from "./pages/Manufacturing/BOM";
import ProductionPlanning from "./pages/Manufacturing/ProductionPlanning";
import ProductionOrders from "./pages/Manufacturing/ProductionOrders";
import MaterialIssue from "./pages/Manufacturing/MaterialIssue";
import WorkOrders from "./pages/Manufacturing/WorkOrders";
import AssemblyProcess from "./pages/Manufacturing/AssemblyProcess";
import QualityControl from "./pages/Manufacturing/QualityControl";
import FinishedGoodsEntry from "./pages/Manufacturing/FinishedGoodsEntry";
import ProductionCosting from "./pages/Manufacturing/ProductionCosting";
import Categories from "./pages/product-settings/Categories";
import SubCategories from "./pages/product-settings/SubCategories";
import Brands from "./pages/product-settings/Brands";
import Units from "./pages/product-settings/Units";
import HsnCodes from "./pages/product-settings/HsnCodes";
import Warehouses from "./pages/product-settings/Warehouses";
import Products from "./pages/product-master/Products";
import RawMaterials from "./pages/product-master/RawMaterials";
import Components from "./pages/product-master/Components";
import InventoryWorkspace from "./pages/inventory/InventoryWorkspace";

const App = () => {
  const dispatch = useDispatch();
  const { signOut } = usePermissions();
  const [loading, setLoading] = useState(true);
  const [restoreError, setRestoreError] = useState(false);
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const currentUser = useSelector((state) => state.users.currentUser);

  useEffect(() => {
    let active = true;
    const fetchInitialData = async () => {
      const token = localStorage.getItem("token");
      if (!token) {
        if (active) { setRestoreError(false); setLoading(false); }
        return;
      }
      try {
        const { data } = await axiosInstance.get("/auth/me", { timeout: 10000 });
        if (!active || localStorage.getItem('token') !== token) return;
        dispatch(postLogin(data));
        setRestoreError(false);
      } catch (error) {
        if (!active) return;
        const outcome = recoveryOutcome(error, token, localStorage.getItem('token'));
        if (outcome === 'expired') { localStorage.removeItem('token'); dispatch(getLogout()); }
        else if (outcome === 'retry') setRestoreError(true);
      } finally {
        if (active) setLoading(false);
      }
    };
    fetchInitialData();
    return () => { active = false; };
  }, [dispatch, restoreAttempt]);

  useEffect(() => {
    if (!currentUser?._id || !localStorage.getItem('token')) return undefined;
    const socket = initSocket();
    registerSocketListeners(socket, dispatch);
    return () => disconnectSocket();
  }, [dispatch, currentUser]);

  if (loading) {
    return (
      <div className="bg-gray-50 flex justify-center items-center h-screen">
        Loading...
      </div>
    );
  }

  if (restoreError && !currentUser) {
    return <div role="alert" className="min-h-screen flex flex-col items-center justify-center gap-4 p-6">
      <p>We couldn’t restore your session. Your session is kept while the service is unavailable.</p>
      <div className="flex gap-4">
        <button type="button" className="underline" onClick={() => { setRestoreError(false); setLoading(true); setRestoreAttempt((value) => value + 1); }}>Retry</button>
        <button type="button" className="underline" onClick={() => { void signOut().then(() => setRestoreError(false)); }}>Sign out</button>
      </div>
    </div>;
  }

  return (
    <>
      <Routes>
        <Route
          path="/"
          element={currentUser ? <Layout /> : <Navigate to="/login" replace />}
        >
          <Route index element={<Dashboard />} />

          <Route path="/employee/edit" element={<EditEmployee />} />

          {/* Leads */}
          <Route
            path="leads"
            element={
              <ProtectedRoute>
                <Leads />
              </ProtectedRoute>
            }
          />
          
          <Route path="leads/create" element={<CreateLead />} />
          <Route path="/delivery/edit/:id" element={<EditDelivery />} />
          <Route path="/tickets" element={<ViewTickets />} />
          <Route path="/tickets/:id" element={<TicketDetails />} />
          <Route path="/editLead/:id" element={<EditLead />}/>
          <Route path="/purchase-request" element={<PurchaseRequest />}/>
          <Route path="/erp-dashboard" element={<ERPDashboard />}/>
          <Route path="/purchase-requisitions" element={<PurchaseRequisitionPage />}/>
          <Route path="/rfqs" element={<RFQList />}/>
          <Route path="/procurement/rfq/create" element={<CreateRFQ />}/>
          <Route path="/procurement/rfqs/:id"  element={<RFQDetails />}/>
          <Route path="/procurement/purchase-orders" element={<PurchaseOrderList />}/>
          <Route path="/procurement/purchase-orders/:id" element={<PurchaseOrderDetails />}/>
          <Route path="/procurement/grns" element={<GRNList />}/>
          <Route path="/procurement/grns/create" element={<CreateGRN />}/>
          <Route path="/procurement/grns/:id" element={<GRNDetails />}/>
          <Route path="/procurement/purchase-bills" element={<PurchaseBillList />}/>
          <Route path="/procurement/purchase-bills/new" element={<CreatePurchaseBill />}/>
          <Route path="/procurement/purchase-bills/:id" element={<PurchaseBillDetails />}/>

          {/* Billing & Finance Routes */}
          <Route
            path="invoice-management"
            element={
              <ProtectedRoute>
                <InvoiceManagement />
              </ProtectedRoute>
            }
          />
          <Route
            path="credit-notes"
            element={
              <ProtectedRoute>
                <CreditNotes />
              </ProtectedRoute>
            }
          />
          <Route
            path="debit-notes"
            element={
              <ProtectedRoute>
                <DebitNotes />
              </ProtectedRoute>
            }
          />
          <Route
            path="customer-payments"
            element={
              <ProtectedRoute>
                <CustomerPayments />
              </ProtectedRoute>
            }
          />
          <Route path="subscriptions" element={<ProtectedRoute><Subscriptions /></ProtectedRoute>} />
          <Route
            path="supplier-payments"
            element={
              <ProtectedRoute>
                <SupplierPayments />
              </ProtectedRoute>
            }
          />
          <Route path="supplier-payments/:id" element={<ProtectedRoute><SupplierPaymentDetails /></ProtectedRoute>} />
          <Route path="accounts-payable" element={<ProtectedRoute><AccountsPayable /></ProtectedRoute>} />
          <Route path="accounts-payable/:id" element={<ProtectedRoute><AccountsPayableDetails /></ProtectedRoute>} />
          <Route
            path="expenses"
            element={
              <ProtectedRoute>
                <Expenses />
              </ProtectedRoute>
            }
          />
          <Route
            path="customer-ledger"
            element={
              <ProtectedRoute>
                <CustomerLedger />
              </ProtectedRoute>
            }
          />
          <Route
            path="supplier-ledger"
            element={
              <ProtectedRoute>
                <SupplierLedger />
              </ProtectedRoute>
            }
          />
          <Route
            path="cash-bank-management"
            element={
              <ProtectedRoute>
                <CashBankManagement />
              </ProtectedRoute>
            }
          />
          <Route
            path="gst-management"
            element={
              <ProtectedRoute>
                <GSTManagement />
              </ProtectedRoute>
            }
          />

          {/* Delivery & Dispatch */}
          <Route
            path="dispatch-orders"
            element={
              <ProtectedRoute>
                <DispatchOrders />
              </ProtectedRoute>
            }
          />
          <Route
            path="packing-list"
            element={
              <ProtectedRoute>
                <PackingList />
              </ProtectedRoute>
            }
          />
          <Route
            path="vehicle-allocation"
            element={
              <ProtectedRoute>
                <VehicleAllocation />
              </ProtectedRoute>
            }
          />
          <Route
            path="shipment-tracking"
            element={
              <ProtectedRoute>
                <ShipmentTracking />
              </ProtectedRoute>
            }
          />
          <Route
            path="delivery-challan"
            element={
              <ProtectedRoute>
                <DeliveryChallan />
              </ProtectedRoute>
            }
          />
          <Route
            path="delivery-confirmation"
            element={
              <ProtectedRoute>
                <DeliveryConfirmation />
              </ProtectedRoute>
            }
          />
          <Route
            path="transporters-master"
            element={
              <ProtectedRoute>
                <TransportersMaster />
              </ProtectedRoute>
            }
          />

          {/* Returns & Replacements */}
          <Route
            path="returns"
            element={
              <ProtectedRoute>
                <Returns />
              </ProtectedRoute>
            }
          />

          {/* Product Settings */}
          <Route path="product-master/products" element={<ProtectedRoute><Products /></ProtectedRoute>} />
          <Route path="product-master/raw-materials" element={<ProtectedRoute><RawMaterials /></ProtectedRoute>} />
          <Route path="product-master/components" element={<ProtectedRoute><Components /></ProtectedRoute>} />
          <Route path="inventory/overview" element={<ProtectedRoute><InventoryWorkspace mode="overview" /></ProtectedRoute>} />
          <Route path="inventory/stock-in" element={<ProtectedRoute><InventoryWorkspace mode="in" /></ProtectedRoute>} />
          <Route path="inventory/stock-out" element={<ProtectedRoute><InventoryWorkspace mode="out" /></ProtectedRoute>} />
          <Route path="inventory/transfer" element={<ProtectedRoute><InventoryWorkspace mode="transfer" /></ProtectedRoute>} />
          <Route path="inventory/audit" element={<ProtectedRoute><InventoryWorkspace mode="audit" /></ProtectedRoute>} />
          <Route path="inventory/transactions" element={<ProtectedRoute><InventoryWorkspace mode="transactions" /></ProtectedRoute>} />
          <Route path="inventory/reorder-alerts" element={<ProtectedRoute><InventoryWorkspace mode="reorder" /></ProtectedRoute>} />

          <Route path="product-settings/categories" element={<ProtectedRoute><Categories /></ProtectedRoute>} />
          <Route path="product-settings/subcategories" element={<ProtectedRoute><SubCategories /></ProtectedRoute>} />
          <Route path="product-settings/brands" element={<ProtectedRoute><Brands /></ProtectedRoute>} />
          <Route path="product-settings/units" element={<ProtectedRoute><Units /></ProtectedRoute>} />
          <Route path="product-settings/hsn-codes" element={<ProtectedRoute><HsnCodes /></ProtectedRoute>} />
          <Route path="product-settings/warehouses" element={<ProtectedRoute><Warehouses /></ProtectedRoute>} />

          {/* Manufacturing */}
          <Route
            path="bom"
            element={
              <ProtectedRoute>
                <BOM />
              </ProtectedRoute>
            }
          />
          <Route
            path="production-planning"
            element={
              <ProtectedRoute>
                <ProductionPlanning />
              </ProtectedRoute>
            }
          />
          <Route
            path="production-orders"
            element={
              <ProtectedRoute>
                <ProductionOrders />
              </ProtectedRoute>
            }
          />
          <Route
            path="material-issue"
            element={
              <ProtectedRoute>
                <MaterialIssue />
              </ProtectedRoute>
            }
          />
          <Route
            path="work-orders"
            element={
              <ProtectedRoute>
                <WorkOrders />
              </ProtectedRoute>
            }
          />
          <Route
            path="assembly-process"
            element={
              <ProtectedRoute>
                <AssemblyProcess />
              </ProtectedRoute>
            }
          />
          <Route
            path="quality-control"
            element={
              <ProtectedRoute>
                <QualityControl />
              </ProtectedRoute>
            }
          />
          <Route
            path="finished-goods-entry"
            element={
              <ProtectedRoute>
                <FinishedGoodsEntry />
              </ProtectedRoute>
            }
          />
          <Route
            path="production-costing"
            element={
              <ProtectedRoute>
                <ProductionCosting />
              </ProtectedRoute>
            }
          />

          {/* ✅ ADD TICKET HERE */}
          <Route
            path="ticket"
            element={
              <ProtectedRoute>
                <Ticket />
              </ProtectedRoute>
            }
          />

          {/* Opportunities */}
          <Route
            path="opportunities"
            element={
              <ProtectedRoute>
                <Opportunies />
              </ProtectedRoute>
            }
          />

          {/* Enquiry */}
          <Route
            path="enquiry"
            element={
              <ProtectedRoute>
                <Enquiry />
              </ProtectedRoute>
            }
          />
        <Route
  path="/view/:type/:id"
  element={<LeadView />}
/>

          {/* Quotation */}
          <Route
            path="quotation"
            element={
              <ProtectedRoute>
                <Quotation />
              </ProtectedRoute>
            }
          />
         
          <Route path="addQuotation/:id" element={<AddQuotation />} />

          {/* Converted */}
          <Route
            path="converted"
            element={
              <ProtectedRoute>
                <Converted />
              </ProtectedRoute>
            }
          />
          <Route path="convertedView/:id" element={<ConvertedView />} />

          {/* ✅ DELIVERY ROUTE (ADDED HERE) */}
          <Route
            path="delivery"
            element={
              <ProtectedRoute>
                <Delivery />
              </ProtectedRoute>
            }
          />

          {/* Followup */}
          <Route path="followup" element={<FollowUp />} />

          {/* Account */}
          <Route
            path="account"
            element={
              <ProtectedRoute>
                <Account />
              </ProtectedRoute>
            }
          />
          <Route path="accountView/:id" element={<AccountView />} />

          {/* Report */}
          <Route
            path="report"
            element={
              <ProtectedRoute>
                <Report />
              </ProtectedRoute>
            }
          />

          {/* History */}
          <Route
            path="leadsHistory"
            element={
              <ProtectedRoute>
                <LeadsHistory />
              </ProtectedRoute>
            }
          />
          <Route path="leadsHistoryView" element={<HistoryDetails />} />

          {/* Others */}
          <Route path="calendar" element={<Calendar />} />

          <Route
            path="activityLogs"
            element={
              <ProtectedRoute>
                <ActivityLogs />
              </ProtectedRoute>
            }
          />

          <Route
            path="createUser"
            element={
              <ProtectedRoute>
                <CreateUser />
              </ProtectedRoute>
            }
          />

          <Route
            path="users"
            element={
              <ProtectedRoute>
                <Users />
              </ProtectedRoute>
            }
          />
          <Route path="usersView" element={<UserDetails />} />
          <Route path="permission-management" element={<PermissionManagement />} />

          <Route
            path="trash"
            element={
              <ProtectedRoute>
                <Trash />
              </ProtectedRoute>
            }
          />

          <Route path="profile" element={<Profile />} />
        </Route>

        {/* Auth */}
        <Route path="/login" element={<Login />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password/:uid/:uToken" element={<ResetPassword />} />

        <Route path="*" element={<NotFound />} />
      </Routes>

      <Toaster />
    </>
  );
};

export default App;
