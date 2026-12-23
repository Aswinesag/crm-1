import axiosInstance from "../api/axiosInstance.jsx";

export const getAllPurchaseOrders = async () => (await axiosInstance.get("/purchase-orders")).data.data;
export const getPurchaseOrderById = async (id) => (await axiosInstance.get(`/purchase-orders/${id}`)).data.data;
export const approvePurchaseOrder = async (id) => (await axiosInstance.put(`/purchase-orders/${id}/status`, { status: "APPROVED" })).data.data;
