"use client";
import BookingActions from "./BookingActions";
import toast from "react-hot-toast";
import Swal from "sweetalert2";
import { useState, useEffect } from "react";
import {
  REFUND_CANCEL_HOURS_BEFORE_SLOT,
  isBeforeUserCancelDeadline,
  getBkashRefundAmount,
  isBkashRefundable,
} from "@/lib/refundConfig";

export default function BookingTableRow({ booking, role, refetch }) {
  const isCustomer = role === "REGULAR_CUSTOMER" || role === "SPECIAL_CUSTOMER";
  const [currentStatus, setCurrentStatus] = useState(booking.customerStatus || "selected status");
  const [submittingCancel, setSubmittingCancel] = useState(false);

  useEffect(() => {
    setCurrentStatus(booking.customerStatus || "selected status");
  }, [booking.customerStatus]);

  const refundStatus = booking.refundStatus || "none";
  const isPendingCancelRequest = refundStatus === "pending";
  const canUserCancel =
    booking.status === "confirmed" &&
    refundStatus === "none" &&
    isBeforeUserCancelDeadline(booking);
  const refundAmount = getBkashRefundAmount(booking);

  const handleCustomerStatusChange = async (newStatus) => {
    const oldStatus = currentStatus;
    setCurrentStatus(newStatus); // Optimistic update

    try {
      const response = await fetch(`/api/bookings/${booking._id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customerStatus: newStatus }),
      });

      if (response.ok) {
        toast.success(`Customer status updated to ${newStatus}`);
        refetch();
      } else {
        toast.error("Failed to update customer status");
        setCurrentStatus(oldStatus); // Rollback
      }
    } catch (error) {
      toast.error("An error occurred");
      setCurrentStatus(oldStatus); // Rollback
    }
  };

  const handleUserCancelRequest = async () => {
    if (!canUserCancel || submittingCancel) return;

    const bkashNote = isBkashRefundable(booking)
      ? `<p style="margin-top:8px;color:#155724;font-weight:600;">Eligible bKash Refund: ৳${refundAmount}</p>`
      : "";

    const result = await Swal.fire({
      title: "Request Slot Cancellation?",
      html: `
        <p style="font-size:14px;">Are you sure you want to cancel your slot on <strong>${new Date(booking.bookingDate).toLocaleDateString()}</strong> (${booking.timeSlot})?</p>
        ${bkashNote}
        <p style="font-size:12px;color:#666;margin-top:6px;">Your request will be sent to admin for approval. Once approved, your bKash advance will be refunded automatically.</p>
      `,
      input: "textarea",
      inputLabel: "Cancellation Reason (Optional)",
      inputPlaceholder: "Why do you want to cancel this slot?",
      icon: "warning",
      showCancelButton: true,
      confirmButtonColor: "#dc3545",
      cancelButtonColor: "#6c757d",
      confirmButtonText: "Yes, Request Cancel",
    });

    if (!result.isConfirmed) return;

    setSubmittingCancel(true);
    try {
      const response = await fetch(`/api/bookings/${booking._id}/cancel-request`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: result.value || "" }),
      });

      const data = await response.json();
      if (response.ok) {
        toast.success(data.message || "Cancellation request submitted!");
        refetch();
      } else {
        toast.error(data.message || "Failed to submit cancellation request");
      }
    } catch (error) {
      toast.error("An error occurred while submitting request");
    } finally {
      setSubmittingCancel(false);
    }
  };

  const renderUserAction = () => {
    if (refundStatus === "pending") {
      return (
        <span className="refund-pill refund-pill--pending">
          Cancel Requested
        </span>
      );
    }

    if (refundStatus === "refunded") {
      return (
        <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
          <span className="refund-pill refund-pill--refunded">
            Refunded{booking.refundAmount ? ` (৳${booking.refundAmount})` : ""}
          </span>
          {booking.refundTrxID && (
            <small style={{ fontSize: "10px", color: "#155724" }}>
              Trx: {booking.refundTrxID}
            </small>
          )}
        </div>
      );
    }

    if (refundStatus === "rejected") {
      return (
        <span
          className="refund-pill refund-pill--rejected"
          title={booking.refundRejectReason || "Rejected by admin"}
        >
          Cancel Rejected
        </span>
      );
    }

    if (booking.status === "confirmed") {
      return (
        <button
          type="button"
          className={`booking-action-btn ${
            canUserCancel ? "booking-action-btn--cancel" : "booking-action-btn--disabled"
          }`}
          disabled={!canUserCancel || submittingCancel}
          onClick={handleUserCancelRequest}
          title={
            canUserCancel
              ? `Cancel slot & request bKash refund (available up to ${REFUND_CANCEL_HOURS_BEFORE_SLOT} hours before slot)`
              : `Cancel disabled: must cancel at least ${REFUND_CANCEL_HOURS_BEFORE_SLOT} hours before slot start time`
          }
        >
          {submittingCancel ? "Sending..." : "Cancel"}
        </button>
      );
    }

    return <span style={{ color: "#999" }}>—</span>;
  };

  return (
    <tr
      className={!isCustomer && isPendingCancelRequest ? "booking-row--cancel-request" : ""}
    >
      <td>{new Date(booking.bookingDate).toLocaleDateString()} ({new Date(booking.bookingDate).toLocaleDateString('en-US', { weekday: 'short' })})</td>
      <td>{booking.timeSlot}</td>
      <td>{booking.bookingForName}</td>
      <td>{booking.bookingForPhone}</td>
      <td>{booking.arenaName}</td>
      <td>৳{booking.originalAmount}</td>
      {/* <td>৳{booking.paidAmount}</td> */}
      <td>
        ৳
        {booking.paymentType === "cod"
          ? booking.cashAmount || booking.paidAmount || 0
          : booking.paidAmount || 0}
      </td>
      <td style={{ minWidth: '80px', textAlign: 'center' }}>
        {booking.couponCode && booking.discountAmount ? (
          <span style={{ color: '#28a745', fontSize: '12px', fontWeight: '600' }}>
            {booking.couponCode}<br />
            <span style={{ color: '#dc3545', fontWeight: 'bold' }}>-৳{booking.discountAmount}</span>
          </span>
        ) : (
          <span style={{ color: '#999', fontSize: '14px' }}>—</span>
        )}
      </td>
      <td style={{ minWidth: '90px' }}>
        {booking.originalAmount && booking.discountAmount > 0 ? (
          <div>
            <div style={{ textDecoration: 'line-through', color: '#999', fontSize: '11px' }}>
              ৳{booking.originalAmount}
            </div>
            <strong style={{ color: '#28a745', fontSize: '14px' }}>৳{booking.totalAmount || 0}</strong>
          </div>
        ) : (
          <strong style={{ fontSize: '14px' }}>৳{booking.totalAmount || 0}</strong>
        )}
      </td>
      <td>{booking.transactionId || "—"}</td>
      <td style={{ 
        fontSize: '11px', 
        fontStyle: 'italic', 
        color: '#555',
        maxWidth: '200px',
        whiteSpace: 'normal',
        wordBreak: 'break-word',
        lineHeight: '1.2'
      }}>
        {booking.notes || "—"}
      </td>
      {!isCustomer && (
        <td style={{ 
          fontSize: '11px', 
          fontStyle: 'italic', 
          color: '#dc3545', 
          fontWeight: 'bold',
          maxWidth: '250px',
          whiteSpace: 'normal',
          wordBreak: 'break-word',
          lineHeight: '1.2'
        }}>
          {booking.cancelNote || "—"}
        </td>
      )}
      {!isCustomer && (
        <td>
          <select
            value={currentStatus}
            onChange={(e) => handleCustomerStatusChange(e.target.value)}
            style={{
              padding: "4px 8px",
              borderRadius: "4px",
              border: "1px solid #ccc",
              fontSize: "12px",
              cursor: "pointer",
              backgroundColor: 
                currentStatus === 'Call Received' ? '#358538' : 
                currentStatus === 'Call Not Received' ? '#d32f2f' : 
                currentStatus === 'Phone Off' ? '#757575' : '#f9f9f9',
              color: currentStatus === 'selected status' ? '#000' : '#fff',
              fontWeight: 'bold',
              outline: "none"
            }}
          >
            <option value="selected status" style={{ backgroundColor: '#fff', color: '#000' }}>Selected Status</option>
            <option value="Call Received" style={{ backgroundColor: '#fff', color: '#000' }}>Call Received</option>
            <option value="Call Not Received" style={{ backgroundColor: '#fff', color: '#000' }}>Call Not Received</option>
            <option value="Phone Off" style={{ backgroundColor: '#fff', color: '#000' }}>Phone Off</option>
          </select>
        </td>
      )}
      <td>
        <div style={{ display: "flex", flexDirection: "column", gap: "4px", alignItems: "flex-start" }}>
          <span
            style={{
              padding: "4px 8px",
              borderRadius: "4px",
              fontSize: "12px",
              fontWeight: "bold",
              textTransform: "capitalize",
              display: "inline-block",
              backgroundColor:
                booking.status === "confirmed"
                  ? "#ffc107"
                  : booking.status === "completed"
                  ? "#28a745"
                  : booking.status === "cancelled"
                  ? "#dc3545"
                  : "#e2e3e5",
              color:
                booking.status === "confirmed"
                  ? "#000"
                  : booking.status === "completed" || booking.status === "cancelled"
                  ? "#fff"
                  : "#000",
            }}
          >
            {booking.status}
          </span>
          {!isCustomer && isPendingCancelRequest && (
            <span className="refund-pill refund-pill--pending">
              Cancel Requested
            </span>
          )}
          {!isCustomer && refundStatus === "refunded" && (
            <span className="refund-pill refund-pill--refunded">
              Refunded ৳{booking.refundAmount || refundAmount}
            </span>
          )}
          {!isCustomer && refundStatus === "rejected" && (
            <span className="refund-pill refund-pill--rejected">
              Cancel Rejected
            </span>
          )}
        </div>
      </td>
      <td>
        {isCustomer ? (
          renderUserAction()
        ) : (
          <BookingActions booking={booking} role={role} refetch={refetch} />
        )}
      </td>
    </tr>
  );
}
