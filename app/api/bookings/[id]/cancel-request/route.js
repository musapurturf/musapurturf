import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { connectDB } from "@/lib/mongodb";
import Booking from "@/models/Booking";
import User from "@/models/User";
import {
  REFUND_CANCEL_HOURS_BEFORE_SLOT,
  isBeforeUserCancelDeadline,
} from "@/lib/refundConfig";

const normalizePhone = (phone) => {
  if (!phone) return "";
  return String(phone).replace(/[\s+-]/g, "");
};

export async function POST(req, { params }) {
  try {
    const { id } = await params;
    const session = await auth();

    if (!session) {
      return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    }

    await connectDB();

    const booking = await Booking.findById(id);
    if (!booking) {
      return NextResponse.json({ message: "Booking not found" }, { status: 404 });
    }

    // Verify the booking belongs to the logged-in user
    const dbUser = session.user.email
      ? await User.findOne({ email: session.user.email })
      : null;

    const userIdStr = (dbUser?._id || session.user.id || "").toString();
    const userPhone = normalizePhone(dbUser?.phone || session.user.phone);
    const bookingPhone = normalizePhone(booking.bookingForPhone);

    const isOwnerById =
      booking.user && userIdStr && booking.user.toString() === userIdStr;
    const isOwnerByPhone =
      userPhone &&
      bookingPhone &&
      (bookingPhone.endsWith(userPhone) || userPhone.endsWith(bookingPhone));

    if (!isOwnerById && !isOwnerByPhone) {
      return NextResponse.json(
        { message: "You can only cancel your own bookings" },
        { status: 403 }
      );
    }

    // Check booking status
    if (booking.status !== "confirmed") {
      return NextResponse.json(
        { message: "Only confirmed bookings can be cancelled" },
        { status: 400 }
      );
    }

    // Prevent duplicate requests
    if (booking.refundStatus === "pending") {
      return NextResponse.json(
        { message: "A cancellation request is already pending for this booking" },
        { status: 400 }
      );
    }

    if (booking.refundStatus === "refunded") {
      return NextResponse.json(
        { message: "This booking has already been refunded" },
        { status: 400 }
      );
    }

    if (booking.refundStatus === "rejected") {
      return NextResponse.json(
        { message: "Your previous cancellation request was already rejected" },
        { status: 400 }
      );
    }

    // Strictly enforce the configurable hours-before-slot deadline
    if (!isBeforeUserCancelDeadline(booking)) {
      return NextResponse.json(
        {
          message: `Cancellation is only allowed at least ${REFUND_CANCEL_HOURS_BEFORE_SLOT} hours before the slot start time.`,
        },
        { status: 400 }
      );
    }

    let reason = "";
    try {
      const body = await req.json();
      reason = body?.reason ? String(body.reason).trim() : "";
    } catch {
      reason = "";
    }

    booking.refundStatus = "pending";
    booking.refundRequestedAt = new Date();
    booking.refundReason = reason || "User requested slot cancellation";
    booking.cancelNote = reason
      ? `User Cancel Request: ${reason}`
      : "User Cancel Request";

    await booking.save();

    return NextResponse.json(
      {
        message: "Cancellation request submitted. Waiting for admin approval.",
        booking,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("CANCEL REQUEST ERROR:", error);
    return NextResponse.json(
      { message: error.message || "Failed to submit cancellation request" },
      { status: 500 }
    );
  }
}
