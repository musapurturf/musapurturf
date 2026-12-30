import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { connectDB } from "@/lib/mongodb";
import Booking from "@/models/Booking";
import Transaction from "@/models/Transaction";
import User from "@/models/User";
import { refundBkashPayment } from "@/lib/bkash";
import {
  REFUND_REQUEST_APPROVAL_ROLES,
  LATE_CANCEL_OVERRIDE_ROLES,
  getBkashRefundAmount,
} from "@/lib/refundConfig";

const BKASH_SYSTEM_ID = "6645db7d6927a63aab41c000";

export async function POST(req, { params }) {
  try {
    const { id } = await params;
    const session = await auth();

    if (!session) {
      return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    }

    const role = session.user.role;
    const body = await req.json();
    const { action, reason } = body || {};

    if (!["approve", "reject", "direct_refund"].includes(action)) {
      return NextResponse.json({ message: "Invalid action" }, { status: 400 });
    }

    // Role authorization checks
    if (action === "direct_refund") {
      if (!LATE_CANCEL_OVERRIDE_ROLES.includes(role)) {
        return NextResponse.json(
          {
            message:
              "Only Super Admin and General Admin can process direct cancellation & bKash refund after the deadline.",
          },
          { status: 403 }
        );
      }
    } else {
      if (!REFUND_REQUEST_APPROVAL_ROLES.includes(role)) {
        return NextResponse.json({ message: "Forbidden" }, { status: 403 });
      }
    }

    await connectDB();

    const booking = await Booking.findById(id);
    if (!booking) {
      return NextResponse.json({ message: "Booking not found" }, { status: 404 });
    }

    const adminUser = await User.findOne({ email: session.user.email });
    if (!adminUser) {
      return NextResponse.json(
        { message: "Admin user not found" },
        { status: 404 }
      );
    }

    if (booking.status !== "confirmed") {
      return NextResponse.json(
        { message: `Booking is already ${booking.status} and cannot be processed.` },
        { status: 400 }
      );
    }

    if (booking.refundStatus === "refunded") {
      return NextResponse.json(
        { message: "This booking has already been refunded." },
        { status: 400 }
      );
    }

    if ((action === "approve" || action === "reject") && booking.refundStatus !== "pending") {
      return NextResponse.json(
        { message: "No pending cancellation request found for this booking." },
        { status: 400 }
      );
    }

    // HANDLE REJECT
    if (action === "reject") {
      const rejectReason = reason ? String(reason).trim() : "Rejected by admin";
      booking.refundStatus = "rejected";
      booking.refundProcessedAt = new Date();
      booking.refundProcessedBy = adminUser._id;
      booking.refundProcessedByName = adminUser.name;
      booking.refundRejectReason = rejectReason;
      booking.cancelNote = `${booking.cancelNote ? booking.cancelNote + " | " : ""}Rejected by ${adminUser.name}: ${rejectReason}`;

      await booking.save();

      return NextResponse.json(
        {
          message: "Cancellation request rejected. Booking remains confirmed.",
          booking,
        },
        { status: 200 }
      );
    }

    // HANDLE APPROVE OR DIRECT_REFUND
    const refundAmount = getBkashRefundAmount(booking);
    const hasBkashGatewayData =
      booking.paymentMethod === "BKASH" &&
      Boolean(booking.bkashPaymentID) &&
      Boolean(booking.transactionId) &&
      refundAmount > 0;

    if (action === "direct_refund" && !hasBkashGatewayData) {
      return NextResponse.json(
        {
          message:
            "This booking does not have a bKash Payment ID / TrxID for automatic bKash refund.",
        },
        { status: 400 }
      );
    }

    const finalReason =
      (reason && String(reason).trim()) ||
      booking.refundReason ||
      (action === "direct_refund"
        ? `Direct cancellation & refund by ${adminUser.name}`
        : "User cancellation approved by admin");

    let bkashResult = null;

    if (hasBkashGatewayData) {
      // Call official bKash Refund Transaction API
      bkashResult = await refundBkashPayment({
        paymentID: booking.bkashPaymentID,
        trxID: booking.transactionId,
        amount: refundAmount,
        sku: booking.arenaName || "Turf Slot",
        reason: finalReason,
      });

      const isSuccess =
        bkashResult &&
        bkashResult.statusCode === "0000" &&
        (bkashResult.transactionStatus === "Completed" ||
          Boolean(bkashResult.refundTrxID));

      if (!isSuccess) {
        console.error("bKash Refund Failed Response:", bkashResult);
        return NextResponse.json(
          {
            message:
              bkashResult?.statusMessage ||
              bkashResult?.errorMessage ||
              "bKash refund API returned an unsuccessful response",
            bkashResponse: bkashResult,
          },
          { status: 400 }
        );
      }

      const refundedAmt = parseFloat(bkashResult.amount) || refundAmount;

      booking.status = "cancelled";
      booking.refundStatus = "refunded";
      booking.refundAmount = refundedAmt;
      booking.refundTrxID = bkashResult.refundTrxID || null;
      booking.refundReason = finalReason;
      booking.refundProcessedAt = new Date();
      booking.refundProcessedBy = adminUser._id;
      booking.refundProcessedByName = adminUser.name;
      booking.cancelNote = `${finalReason} | bKash Refunded ৳${refundedAmt} (Refund TrxID: ${bkashResult.refundTrxID || "N/A"}) by ${adminUser.name}`;

      await booking.save();

      // Record cancellation/refund transaction
      await Transaction.create({
        booking: booking._id,
        receiver: BKASH_SYSTEM_ID,
        receiverName: "Bkash System",
        amount: refundedAmt,
        transactionType: "cancellation",
        paymentStatus: "cancelled",
        bookingStatus: "cancelled",
        arenaName: booking.arenaName,
        bookingDate: booking.bookingDate,
        timeSlot: booking.timeSlot,
        customerName: booking.bookingForName || "Unknown Customer",
        customerPhone: booking.bookingForPhone || "N/A",
        notes: `bKash Refund ${action === "direct_refund" ? "(Direct Admin Refund)" : "(Approved Request)"} by ${adminUser.name}. Refund TrxID: ${bkashResult.refundTrxID || "N/A"}. Reason: ${finalReason}`,
        couponCode: booking.couponCode || null,
        discountAmount: booking.discountAmount || 0,
        originalAmount: booking.originalAmount || booking.totalAmount,
      });

      return NextResponse.json(
        {
          message: `bKash refund of ৳${refundedAmt} completed successfully!`,
          refundTrxID: bkashResult.refundTrxID,
          refundAmount: refundedAmt,
          bkashResponse: bkashResult,
          booking,
        },
        { status: 200 }
      );
    }

    // Fallback when approving a user cancel request for a non-bKash / legacy booking without bkashPaymentID
    const cancellationAmount = booking.paidAmount || 0;
    const targetUserId = booking.advanceReceiver || adminUser._id;
    const targetUserIdStr = targetUserId ? targetUserId.toString() : "";

    if (cancellationAmount > 0 && targetUserIdStr !== BKASH_SYSTEM_ID) {
      await User.findByIdAndUpdate(targetUserId, {
        $inc: { currentBalance: -cancellationAmount },
      });
    }

    const isBkash = booking.paymentMethod === "BKASH";
    const cancellationReceiverId = isBkash ? BKASH_SYSTEM_ID : adminUser._id;
    const cancellationReceiverName = isBkash ? "Bkash System" : adminUser.name;

    booking.status = "cancelled";
    booking.refundStatus = "refunded";
    booking.refundAmount = cancellationAmount;
    booking.refundReason = finalReason;
    booking.refundProcessedAt = new Date();
    booking.refundProcessedBy = adminUser._id;
    booking.refundProcessedByName = adminUser.name;
    booking.cancelNote = `${finalReason} | Cancelled by ${adminUser.name} (Manual settlement - no bKash PaymentID)`;

    await booking.save();

    await Transaction.create({
      booking: booking._id,
      receiver: cancellationReceiverId,
      receiverName: cancellationReceiverName,
      amount: cancellationAmount,
      transactionType: "cancellation",
      paymentStatus: "cancelled",
      bookingStatus: "cancelled",
      arenaName: booking.arenaName,
      bookingDate: booking.bookingDate,
      timeSlot: booking.timeSlot,
      customerName: booking.bookingForName || "Unknown Customer",
      customerPhone: booking.bookingForPhone || "N/A",
      notes: `User cancellation approved by ${adminUser.name} (No bKash PaymentID on booking). Reason: ${finalReason}`,
      couponCode: booking.couponCode || null,
      discountAmount: booking.discountAmount || 0,
      originalAmount: booking.originalAmount || booking.totalAmount,
    });

    return NextResponse.json(
      {
        message:
          "Booking cancelled. Note: No bKash PaymentID was attached to this booking, so no automatic bKash API refund was triggered.",
        manualRefundOnly: true,
        booking,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("BOOKING REFUND API ERROR:", error);
    return NextResponse.json(
      { message: error.message || "Failed to process refund" },
      { status: 500 }
    );
  }
}
