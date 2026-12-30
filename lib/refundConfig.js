// =========================================================================
// REFUND & CANCELLATION CONFIGURATION
// Update REFUND_CANCEL_HOURS_BEFORE_SLOT (in hours) to change how many hours
// before the booked slot a user is allowed to request cancellation & refund.
// Example: 5 = 5 hours before slot start, 10 = 10 hours before slot start.
// Changing this single value updates both frontend UI and backend APIs.
// =========================================================================
export const REFUND_CANCEL_HOURS_BEFORE_SLOT = 5;

// Admin roles allowed to Approve / Reject user-submitted cancel requests
export const REFUND_REQUEST_APPROVAL_ROLES = [
  "SUPER_ADMIN",
  "GENERAL_ADMIN",
  "MANAGER",
];

// Admin roles allowed to directly Cancel & Refund after the cutoff deadline (e.g. via phone call)
export const LATE_CANCEL_OVERRIDE_ROLES = [
  "SUPER_ADMIN",
  "GENERAL_ADMIN",
];

/**
 * Parse the start time of a slot string like "07:00pm to 08:00pm" or "12:00am to 01:00am".
 * Returns { hour, minute } in 24-hour format, or null if invalid.
 */
export function parseSlotStartTime(timeSlot) {
  if (!timeSlot || typeof timeSlot !== "string") return null;
  const startPart = timeSlot.split(" to ")[0]?.trim();
  if (!startPart) return null;

  const match = startPart.match(/^(\d{1,2}):(\d{2})\s*(am|pm)$/i);
  if (!match) return null;

  let hour = parseInt(match[1], 10);
  const minute = parseInt(match[2], 10);
  const period = match[3].toLowerCase();

  if (period === "pm" && hour !== 12) {
    hour += 12;
  } else if (period === "am" && hour === 12) {
    hour = 0;
  }

  return { hour, minute };
}

/**
 * Compute the exact Date object (epoch) for the booking slot's start time
 * in Bangladesh Standard Time (Asia/Dhaka, UTC+06:00).
 */
export function getBookingSlotStartDate(bookingDate, timeSlot) {
  if (!bookingDate || !timeSlot) return null;

  const parsedTime = parseSlotStartTime(timeSlot);
  if (!parsedTime) return null;

  let dateStr = null;
  if (typeof bookingDate === "string") {
    const isoMatch = bookingDate.match(/^(\d{4}-\d{2}-\d{2})/);
    if (isoMatch) {
      dateStr = isoMatch[1];
    } else {
      const d = new Date(bookingDate);
      if (!isNaN(d.getTime())) {
        dateStr = d.toISOString().split("T")[0];
      }
    }
  } else if (bookingDate instanceof Date && !isNaN(bookingDate.getTime())) {
    dateStr = bookingDate.toISOString().split("T")[0];
  }

  if (!dateStr) return null;

  const hh = String(parsedTime.hour).padStart(2, "0");
  const mm = String(parsedTime.minute).padStart(2, "0");

  // Bangladesh is permanently UTC+06:00 (no DST)
  const slotStart = new Date(`${dateStr}T${hh}:${mm}:00+06:00`);
  return isNaN(slotStart.getTime()) ? null : slotStart;
}

/**
 * Returns remaining hours until the booking slot starts (can be negative if slot passed).
 */
export function getHoursUntilSlot(booking, now = new Date()) {
  if (!booking) return -Infinity;
  const slotStart = getBookingSlotStartDate(booking.bookingDate, booking.timeSlot);
  if (!slotStart) return -Infinity;

  return (slotStart.getTime() - now.getTime()) / (1000 * 60 * 60);
}

/**
 * Returns true if the current time is at least REFUND_CANCEL_HOURS_BEFORE_SLOT
 * hours before the booked slot start time.
 */
export function isBeforeUserCancelDeadline(booking, now = new Date()) {
  const hoursRemaining = getHoursUntilSlot(booking, now);
  return hoursRemaining >= REFUND_CANCEL_HOURS_BEFORE_SLOT;
}

/**
 * Returns true if less than REFUND_CANCEL_HOURS_BEFORE_SLOT hours remain before the slot
 * (i.e. after the user cancellation deadline).
 */
export function isAfterUserCancelDeadline(booking, now = new Date()) {
  return !isBeforeUserCancelDeadline(booking, now);
}

/**
 * Get the bKash advance/paid amount eligible for refund on a booking.
 */
export function getBkashRefundAmount(booking) {
  if (!booking) return 0;
  const amount = Number(booking.advanceAmount || booking.paidAmount || 0);
  return Number.isFinite(amount) && amount > 0 ? amount : 0;
}

/**
 * Returns true if the booking was paid via bKash online gateway and has the
 * required paymentID, trxID, and positive amount to call the bKash Refund API.
 */
export function isBkashRefundable(booking) {
  if (!booking) return false;
  return (
    booking.paymentMethod === "BKASH" &&
    Boolean(booking.bkashPaymentID) &&
    Boolean(booking.transactionId) &&
    getBkashRefundAmount(booking) > 0 &&
    booking.refundStatus !== "refunded"
  );
}
