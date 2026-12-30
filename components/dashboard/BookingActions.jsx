"use client";
import { useState } from "react";
import toast from "react-hot-toast";
import Swal from "sweetalert2";
import {
  REFUND_CANCEL_HOURS_BEFORE_SLOT,
  REFUND_REQUEST_APPROVAL_ROLES,
  LATE_CANCEL_OVERRIDE_ROLES,
  isAfterUserCancelDeadline,
  getBkashRefundAmount,
  isBkashRefundable,
} from "@/lib/refundConfig";

const STATUS_ORDER = ["confirmed", "completed", "cancelled"];

const getStatusStyles = (status) => {
  switch (status) {
    case "confirmed":
      return {
        backgroundColor: "#ffc107",
        color: "#000",
        border: "1px solid #e0a800"
      };
    case "completed":
      return {
        backgroundColor: "#28a745",
        color: "#fff",
        border: "1px solid #1e7e34"
      };
    case "cancelled":
      return {
        backgroundColor: "#dc3545",
        color: "#fff",
        border: "1px solid #bd2130"
      };
    default:
      return {
        backgroundColor: "#f9f9f9",
        color: "#000",
        border: "1px solid #ccc"
      };
  }
};

export default function BookingActions({ booking, role, refetch }) {
  const [processingRefund, setProcessingRefund] = useState(false);

  const canUpdateStatus = ["MANAGER", "GENERAL_ADMIN", "SUPER_ADMIN"].includes(role);
  if (!canUpdateStatus) return null;

  const currentIndex = STATUS_ORDER.indexOf(booking.status);
  const refundStatus = booking.refundStatus || "none";
  const isPendingCancelRequest = refundStatus === "pending" && booking.status === "confirmed";
  const canApproveOrReject = REFUND_REQUEST_APPROVAL_ROLES.includes(role);
  const canDirectLateRefund = LATE_CANCEL_OVERRIDE_ROLES.includes(role);
  const pastUserDeadline = isAfterUserCancelDeadline(booking);
  const bkashRefundable = isBkashRefundable(booking);
  const refundAmount = getBkashRefundAmount(booking);

  const executeStatusUpdate = async (newStatus, note = undefined) => {
    if (newStatus === booking.status) return;

    try {
      const response = await fetch(`/api/bookings/${booking._id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: newStatus,
          cancelNote: note
        }),
      });

      const data = await response.json();
      if (response.ok) {
        toast.success(`Booking status updated to ${newStatus}`);
        refetch();
      } else {
        toast.error(data.message || "Failed to update status");
      }
    } catch (error) {
      toast.error("An error occurred while updating status");
    }
  };

  const handleStatusChange = (e) => {
    const newStatus = e.target.value;
    if (newStatus === booking.status) return;

    // Enforce: within 5 hours of slot, Manager cannot directly cancel
    if (
      newStatus === "cancelled" &&
      !canDirectLateRefund &&
      pastUserDeadline &&
      refundStatus !== "pending"
    ) {
      toast.error(
        `Within ${REFUND_CANCEL_HOURS_BEFORE_SLOT} hours of the slot, only Super Admin or General Admin can cancel.`
      );
      return;
    }

    if (newStatus === "confirmed") {
      Swal.fire({
        title: "Confirm Action",
        text: "Are you sure you want to mark this booking as confirmed?",
        icon: "question",
        showCancelButton: true,
        confirmButtonColor: "#007bff",
        cancelButtonColor: "#6c757d",
        confirmButtonText: "Yes, Confirm",
      }).then((result) => {
        if (result.isConfirmed) {
          executeStatusUpdate(newStatus);
        }
      });
    } else if (newStatus === "completed") {
      Swal.fire({
        title: "Confirm Action",
        text: "Are you sure you want to mark this booking as completed?",
        icon: "warning",
        showCancelButton: true,
        confirmButtonColor: "#28a745",
        cancelButtonColor: "#6c757d",
        confirmButtonText: "Yes, Complete",
      }).then((result) => {
        if (result.isConfirmed) {
          executeStatusUpdate(newStatus);
        }
      });
    } else if (newStatus === "cancelled") {
      Swal.fire({
        title: "Confirm Cancellation",
        input: "textarea",
        inputLabel: "Cancel Note (Required)",
        inputPlaceholder: "Enter reason for cancellation...",
        inputValidator: (value) => {
          if (!value || !value.trim()) {
            return "Cancel note is required!";
          }
        },
        icon: "warning",
        showCancelButton: true,
        confirmButtonColor: "#d33",
        cancelButtonColor: "#6c757d",
        confirmButtonText: "Yes, Cancel Booking",
      }).then((result) => {
        if (result.isConfirmed) {
          executeStatusUpdate(newStatus, result.value);
        }
      });
    }
  };

  const handleApproveRefund = async () => {
    if (processingRefund) return;

    const infoHtml = bkashRefundable
      ? `
        <div style="text-align:left;font-size:14px;line-height:1.6;">
          <p><strong>Customer:</strong> ${booking.bookingForName} (${booking.bookingForPhone})</p>
          <p><strong>Slot:</strong> ${new Date(booking.bookingDate).toLocaleDateString()} — ${booking.timeSlot}</p>
          <p><strong>bKash TrxID:</strong> ${booking.transactionId}</p>
          <p><strong>Refund Amount:</strong> <span style="color:#28a745;font-weight:bold;">৳${refundAmount}</span></p>
          ${booking.refundReason ? `<p><strong>User Reason:</strong> ${booking.refundReason}</p>` : ""}
          <p style="margin-top:10px;color:#dc3545;font-size:13px;">Approving will automatically refund <strong>৳${refundAmount}</strong> via bKash API and cancel this booking.</p>
        </div>
      `
      : `
        <div style="text-align:left;font-size:14px;line-height:1.6;">
          <p><strong>Customer:</strong> ${booking.bookingForName} (${booking.bookingForPhone})</p>
          <p><strong>Slot:</strong> ${new Date(booking.bookingDate).toLocaleDateString()} — ${booking.timeSlot}</p>
          <p style="margin-top:10px;color:#856404;font-size:13px;">Note: No bKash Payment ID found on this booking. Approving will cancel the booking without calling the bKash Refund API.</p>
        </div>
      `;

    const result = await Swal.fire({
      title: "Approve Cancellation & Refund?",
      html: infoHtml,
      icon: "warning",
      showCancelButton: true,
      confirmButtonColor: "#28a745",
      cancelButtonColor: "#6c757d",
      confirmButtonText: bkashRefundable ? `Approve & Refund ৳${refundAmount}` : "Approve & Cancel",
    });

    if (!result.isConfirmed) return;

    setProcessingRefund(true);
    try {
      const response = await fetch(`/api/bookings/${booking._id}/refund`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "approve" }),
      });

      const data = await response.json();
      if (response.ok) {
        if (data.refundTrxID) {
          Swal.fire({
            icon: "success",
            title: "bKash Refund Successful!",
            html: `<p>৳${data.refundAmount} refunded automatically.</p><p><strong>Refund TrxID:</strong> ${data.refundTrxID}</p>`,
            confirmButtonColor: "#28a745",
          });
        } else {
          toast.success(data.message || "Cancellation approved");
        }
        refetch();
      } else {
        Swal.fire({
          icon: "error",
          title: "Refund Failed",
          text: data.message || "Failed to process bKash refund",
          confirmButtonColor: "#dc3545",
        });
      }
    } catch (error) {
      toast.error("An error occurred while processing refund");
    } finally {
      setProcessingRefund(false);
    }
  };

  const handleRejectRefund = async () => {
    if (processingRefund) return;

    const result = await Swal.fire({
      title: "Reject Cancellation Request?",
      text: "The booking will remain confirmed and NO money will be refunded.",
      input: "textarea",
      inputLabel: "Rejection Reason (Optional)",
      inputPlaceholder: "Enter reason for rejecting cancellation...",
      icon: "question",
      showCancelButton: true,
      confirmButtonColor: "#dc3545",
      cancelButtonColor: "#6c757d",
      confirmButtonText: "Yes, Reject Request",
    });

    if (!result.isConfirmed) return;

    setProcessingRefund(true);
    try {
      const response = await fetch(`/api/bookings/${booking._id}/refund`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reject",
          reason: result.value || "Rejected by admin",
        }),
      });

      const data = await response.json();
      if (response.ok) {
        toast.success(data.message || "Cancellation request rejected");
        refetch();
      } else {
        toast.error(data.message || "Failed to reject request");
      }
    } catch (error) {
      toast.error("An error occurred while rejecting request");
    } finally {
      setProcessingRefund(false);
    }
  };

  const handleDirectBkashRefund = async () => {
    if (processingRefund || !canDirectLateRefund || !bkashRefundable) return;

    const result = await Swal.fire({
      title: "Direct Cancel & bKash Refund",
      html: `
        <div style="text-align:left;font-size:14px;line-height:1.6;">
          <p><strong>Customer:</strong> ${booking.bookingForName} (${booking.bookingForPhone})</p>
          <p><strong>Slot:</strong> ${new Date(booking.bookingDate).toLocaleDateString()} — ${booking.timeSlot}</p>
          <p><strong>bKash TrxID:</strong> ${booking.transactionId}</p>
          <p><strong>bKash Advance Refund:</strong> <span style="color:#28a745;font-weight:bold;">৳${refundAmount}</span></p>
          <p style="margin-top:8px;color:#dc3545;font-size:12px;">This will immediately cancel the slot and automatically send ৳${refundAmount} back to the customer's bKash via API.</p>
        </div>
      `,
      input: "textarea",
      inputLabel: "Cancel / Refund Reason (Required)",
      inputPlaceholder: "e.g., Customer called to cancel...",
      inputValidator: (value) => {
        if (!value || !value.trim()) {
          return "Reason is required!";
        }
      },
      icon: "warning",
      showCancelButton: true,
      confirmButtonColor: "#e2136e",
      cancelButtonColor: "#6c757d",
      confirmButtonText: `Cancel & Refund ৳${refundAmount}`,
    });

    if (!result.isConfirmed) return;

    setProcessingRefund(true);
    try {
      const response = await fetch(`/api/bookings/${booking._id}/refund`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "direct_refund",
          reason: result.value,
        }),
      });

      const data = await response.json();
      if (response.ok) {
        Swal.fire({
          icon: "success",
          title: "bKash Refund Successful!",
          html: `<p>৳${data.refundAmount} refunded automatically.</p><p><strong>Refund TrxID:</strong> ${data.refundTrxID}</p>`,
          confirmButtonColor: "#28a745",
        });
        refetch();
      } else {
        Swal.fire({
          icon: "error",
          title: "Refund Failed",
          text: data.message || "Failed to process bKash refund",
          confirmButtonColor: "#dc3545",
        });
      }
    } catch (error) {
      toast.error("An error occurred while processing direct refund");
    } finally {
      setProcessingRefund(false);
    }
  };

  // When a user has a pending cancel request, show Approve & Reject buttons to SUPER_ADMIN, GENERAL_ADMIN, MANAGER
  if (isPendingCancelRequest && canApproveOrReject) {
    return (
      <div className="booking-refund-actions">
        <button
          type="button"
          className="booking-action-btn booking-action-btn--approve"
          disabled={processingRefund}
          onClick={handleApproveRefund}
        >
          {processingRefund ? "Processing..." : "Approve"}
        </button>
        <button
          type="button"
          className="booking-action-btn booking-action-btn--reject"
          disabled={processingRefund}
          onClick={handleRejectRefund}
        >
          Reject
        </button>
      </div>
    );
  }

  return (
    <div className="booking-refund-actions">
      <select
        value={booking.status}
        onChange={handleStatusChange}
        style={{
          padding: "4px 8px",
          borderRadius: "4px",
          fontSize: "12px",
          fontWeight: "bold",
          cursor: "pointer",
          outline: "none",
          ...getStatusStyles(booking.status)
        }}
      >
        {STATUS_ORDER.map((status, index) => {
          const managerBlockedLateCancel =
            status === "cancelled" &&
            !canDirectLateRefund &&
            pastUserDeadline &&
            booking.status !== "cancelled";

          return (
            <option
              key={status}
              value={status}
              disabled={
                index < currentIndex ||
                (status === "cancelled" && booking.status === "completed") ||
                managerBlockedLateCancel
              }
              style={{ backgroundColor: "#fff", color: "#000", fontWeight: "normal" }}
            >
              {status.charAt(0).toUpperCase() + status.slice(1)}
            </option>
          );
        })}
      </select>

      {canDirectLateRefund && booking.status === "confirmed" && bkashRefundable && (
        <button
          type="button"
          className="booking-action-btn booking-action-btn--bkash-refund"
          disabled={processingRefund}
          onClick={handleDirectBkashRefund}
          title={`Directly cancel & refund ৳${refundAmount} via bKash API (Super/General Admin)`}
        >
          {processingRefund ? "..." : "bKash Refund"}
        </button>
      )}
    </div>
  );
}
