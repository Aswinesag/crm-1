import React, { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import axiosInstance from '../api/axiosInstance.jsx';
import { usePermissions } from '../permissions/usePermissions.js';
import { FiArrowLeft, FiUser, FiCalendar, FiInfo } from "react-icons/fi";

const TicketDetails = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { can } = usePermissions();

  const [ticket, setTicket] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState(false);
  const [attachments, setAttachments] = useState([]);
  const [attachmentFile, setAttachmentFile] = useState(null);
  const [attachmentBusy, setAttachmentBusy] = useState(false);

  useEffect(() => {
    const loadTicket = async () => {
      try {
        const { data } = await axiosInstance.get(`/tickets/${id}`);
        setTicket(data.data);
        const attachmentResponse = await axiosInstance.get(`/tickets/${id}/attachments`);
        setAttachments(attachmentResponse.data.data);
      } catch (error) {
        setTicket(null); setError(error.response?.status === 404 ? 'Ticket not found or no longer accessible.' : 'Unable to load ticket.');
      } finally { setLoading(false); }
    };

    loadTicket();
  }, [id]);

  const uploadAttachment = async (event) => {
    event.preventDefault();
    if (!can('ticket_support', 'view') || !can('ticket_support', 'edit') || !attachmentFile || attachmentBusy) return;
    setAttachmentBusy(true); setError('');
    try {
      const body = new FormData(); body.append('file', attachmentFile);
      const { data } = await axiosInstance.post(`/tickets/${id}/attachments`, body);
      setAttachments((current) => [...current, data.data]); setAttachmentFile(null); event.target.reset();
    } catch (err) { if (err.response?.status === 404) setTicket(null); setError(err.response?.data?.message || 'Unable to upload attachment.'); }
    finally { setAttachmentBusy(false); }
  };
  const downloadAttachment = async (entry) => {
    if (!can('ticket_support', 'view')) return;
    try {
      const response = await axiosInstance.get(`/tickets/${id}/attachments/${entry._id}`, { responseType: 'blob' });
      const url = URL.createObjectURL(response.data); const link = document.createElement('a'); link.href = url; link.download = entry.filename; link.click(); URL.revokeObjectURL(url);
    } catch (err) { if (err.response?.status === 404) setTicket(null); setError('Attachment not found or no longer accessible.'); }
  };
  const deleteAttachment = async (entry) => {
    if (!can('ticket_support', 'view') || !can('ticket_support', 'delete') || attachmentBusy) return;
    setAttachmentBusy(true); setError('');
    try { await axiosInstance.delete(`/tickets/${id}/attachments/${entry._id}`); setAttachments((current) => current.filter((item) => item._id !== entry._id)); }
    catch (err) { if (err.response?.status === 404) setTicket(null); setError(err.response?.data?.message || 'Unable to delete attachment.'); }
    finally { setAttachmentBusy(false); }
  };

  const addComment = async (event) => {
    event.preventDefault();
    if (!can('ticket_support', 'view') || !can('ticket_support', 'edit') || !comment.trim() || saving) return;
    setSaving(true); setError('');
    try { const { data } = await axiosInstance.post(`/tickets/${id}/comments`, { text: comment }); setTicket(data.data); setComment(''); }
    catch (err) { if (err.response?.status === 404) setTicket(null); setError(err.response?.data?.message || 'Unable to add comment.'); }
    finally { setSaving(false); }
  };

  // Category Style
  const getCategoryStyle = (category) => {
    switch (category) {
      case "bug":
        return "bg-red-100 text-red-600";
      case "feature":
        return "bg-blue-100 text-blue-600";
      case "support":
        return "bg-green-100 text-green-600";
      default:
        return "bg-gray-100 text-gray-600";
    }
  };

  // Status Style
  const getStatusStyle = (status) => {
    switch (status) {
      case "Active":
        return "bg-green-100 text-green-600";
      case "Pending":
        return "bg-yellow-100 text-yellow-600";
      case "Closed":
        return "bg-gray-200 text-gray-600";
      default:
        return "bg-green-100 text-green-600";
    }
  };

  if (!ticket) {
    return (
      <div className="p-6 text-center text-gray-500">
        {loading ? 'Loading ticket details...' : (error || 'Ticket not found.')}
      </div>
    );
  }

  return (
    <div className="p-6 bg-gradient-to-br from-gray-50 to-gray-100 min-h-screen">

      {/* Back Button */}
      <button
        onClick={() => navigate(-1)}
        className="flex items-center gap-2 text-orange-500 hover:text-orange-600 mb-6"
      >
        <FiArrowLeft /> Back
      </button>

      {/* Main Card */}
      <div className="max-w-4xl mx-auto bg-white rounded-2xl shadow-lg overflow-hidden">

        {/* Header Section */}
        <div className="p-6 border-b bg-gray-50">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">

            {/* Title */}
            <h1 className="text-2xl font-bold text-gray-800">
              {ticket.title}
            </h1>

            {/* Category Badge */}
            <span
              className={`text-xs px-3 py-1 rounded-full font-medium w-fit ${getCategoryStyle(
                ticket.category
              )}`}
            >
              {ticket.category || "N/A"}
            </span>

          </div>
        </div>

        {/* Body */}
        <div className="p-6 space-y-6">

          {/* Image */}
          {ticket.image && (
            <div className="rounded-xl overflow-hidden border shadow-sm">
              <img
                src={ticket.image}
                alt="ticket"
                className="w-full h-64 object-cover hover:scale-105 transition duration-300"
              />
            </div>
          )}

          {/* Description */}
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-500 mb-2">
              <FiInfo /> Description
            </h2>
            <p className="text-gray-700 leading-relaxed bg-gray-50 p-4 rounded-lg border">
              {ticket.description || "No description provided"}
            </p>
          </div>

          {/* Info Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">

            {/* User */}
            <div className="bg-gray-50 p-4 rounded-lg border">
              <h3 className="flex items-center gap-2 text-xs text-gray-500 mb-1">
                <FiUser /> User
              </h3>
              <p className="text-gray-800 font-medium">
                {ticket.user?.name || "Unknown"}
              </p>
            </div>

            {/* Status */}
            <div className="bg-gray-50 p-4 rounded-lg border">
              <h3 className="text-xs text-gray-500 mb-1">
                Status
              </h3>
              <span
                className={`px-3 py-1 text-xs rounded-full font-medium ${getStatusStyle(
                  ticket.status || "Active"
                )}`}
              >
                {ticket.status || "Active"}
              </span>
            </div>

            {/* Date */}
            <div className="bg-gray-50 p-4 rounded-lg border">
              <h3 className="flex items-center gap-2 text-xs text-gray-500 mb-1">
                <FiCalendar /> Date
              </h3>
              <p className="text-gray-700 text-sm">
                {new Date(ticket.createdAt).toLocaleString()}
              </p>
            </div>

          </div>

          <div>
            <h2 className="text-sm font-semibold text-gray-700">Attachments</h2>
            {attachments.length ? <ul className="mt-2 space-y-2">{attachments.map((entry) => <li key={entry._id} className="flex items-center gap-3 text-sm"><button type="button" onClick={() => downloadAttachment(entry)} className="text-orange-700 underline">{entry.filename}</button>{can('ticket_support', 'delete') && <button type="button" disabled={attachmentBusy} onClick={() => deleteAttachment(entry)} className="text-red-700 underline disabled:opacity-50">Delete</button>}</li>)}</ul> : <p className="mt-2 text-sm text-gray-500">No attachments.</p>}
            {can('ticket_support', 'view') && can('ticket_support', 'edit') && <form onSubmit={uploadAttachment} className="mt-3 space-y-2"><label htmlFor="ticket-attachment" className="block text-sm">Upload PNG, JPEG or PDF (maximum 5 MB)</label><input id="ticket-attachment" type="file" accept="image/png,image/jpeg,application/pdf" onChange={(event) => setAttachmentFile(event.target.files?.[0] || null)} /><button type="submit" disabled={!attachmentFile || attachmentBusy} className="rounded bg-orange-600 px-4 py-2 text-white disabled:opacity-50">Upload</button></form>}
          </div>

          <div>
            <h2 className="text-sm font-semibold text-gray-700">Comments</h2>
            {(ticket.comments || []).length ? <ul className="mt-2 space-y-2">{ticket.comments.map((entry) => <li key={entry._id} className="rounded border bg-gray-50 p-3 text-sm"><p className="whitespace-pre-wrap">{entry.text}</p><time className="text-xs text-gray-500">{new Date(entry.createdAt).toLocaleString()}</time></li>)}</ul> : <p className="mt-2 text-sm text-gray-500">No comments yet.</p>}
            {can('ticket_support', 'view') && can('ticket_support', 'edit') && <form onSubmit={addComment} className="mt-3 space-y-2"><label className="block text-sm" htmlFor="ticket-comment">Add a comment</label><textarea id="ticket-comment" maxLength={2000} value={comment} onChange={(event) => setComment(event.target.value)} className="w-full rounded border p-2" /><button type="submit" disabled={saving || !comment.trim()} className="rounded bg-orange-600 px-4 py-2 text-white disabled:opacity-50">{saving ? 'Saving…' : 'Add comment'}</button></form>}
            {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
          </div>

        </div>

      </div>
    </div>
  );
};

export default TicketDetails;
