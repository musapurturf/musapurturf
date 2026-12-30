"use client";
import { useCallback, useEffect, useState } from "react";
import BookingTable from "./BookingTable";
import Loading from "../shared/Loading";
import Link from "next/link";


export default function UserBookings() {
  const [bookings, setBookings] = useState([]);
  const [loading, setLoading] = useState(true);

  const fetchBookings = useCallback(async () => {
    try {
      const res = await fetch("/api/bookings?scope=self&t=" + Date.now());
      const data = await res.json();
      setBookings(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error("User bookings error:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchBookings();
  }, [fetchBookings]);

  if (loading) return <Loading />;
  if (!bookings.length) return (
    <>
      <div className="dashboard__booking">
        <p className="dashboard__booking-title">Booking</p>
        <p className="dashboard__booking-label">You have no bookings currently</p>
        <p className="dashboard__booking-button-wrap">Want to booking now?
          <Link href="/booking">
            <span className="secondary-button">Booking</span>
          </Link>
        </p>
      </div>
    </>
  );

  return <BookingTable filteredBookings={bookings} refetch={fetchBookings} />;
}
