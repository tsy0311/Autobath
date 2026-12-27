import React, { useEffect, useRef, useState } from 'react';
import { BOOKING_STATUS, resolveStatus } from '../services/bookingAdapter';
import { WHATSAPP_URL } from '../constants/shop';

const COPY = {
  [BOOKING_STATUS.HELD]: { label: 'Held', title: 'Your slot is held' },
  [BOOKING_STATUS.CONFIRMED]: { label: 'Confirmed', title: 'Your booking is confirmed' },
  [BOOKING_STATUS.EXPIRED]: { label: 'Expired', title: 'This hold has expired' },
  [BOOKING_STATUS.FAILED]: { label: 'Failed', title: 'Your booking was not accepted' },
};
// No answer from the server: the booking may exist, so never say it failed.
const UNKNOWN_COPY = { label: 'Unknown', title: 'We could not confirm your booking' };

export const formatKL = (iso) =>
  new Date(iso).toLocaleString('en-MY', {
    timeZone: 'Asia/Kuala_Lumpur', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
  }) + ' (Malaysia time)';

// Mock mode only until the server returns a reference and expiry (A1/A2). `record` is a submit outcome from
// createBookingSubmitter (ok:true with reference/expiresAt, or ok:false with kind/message).
export default function BookingConfirmation({ record, onRetry, onEdit, onNewBooking, retrying = false, now = Date.now }) {
  const [tick, setTick] = useState(() => now());
  const heading = useRef(null);
  useEffect(() => {
    const id = setInterval(() => setTick(now()), 30000);
    return () => clearInterval(id);
  }, [now]);
  useEffect(() => {
    heading.current?.focus();
  }, [record.status, record.ok]);

  const status = resolveStatus(record, tick);
  const failed = status === BOOKING_STATUS.FAILED;
  const unknown = failed && record.kind === 'network';
  const { label, title } = unknown ? UNKNOWN_COPY : COPY[status];

  return (
    <section aria-labelledby="booking-result-title" className="space-y-6 text-center">
      <div role={failed ? 'alert' : 'status'}>
        <h3 id="booking-result-title" ref={heading} tabIndex={-1} className="text-2xl font-bold text-primary mb-2">
          {title}
        </h3>
        <p className="inline-block px-3 py-1 rounded-full bg-gray-100 font-semibold" data-testid="booking-status">
          Status: {label}
        </p>
      </div>

      {failed ? (
        <div className="bg-red-50 border-2 border-red-200 rounded-xl p-4 text-left">
          <p className="text-red-800">{record.message}</p>
          {unknown && (
            <p className="text-sm text-gray-700 mt-2">
              Retry sends the same request again and cannot book twice. If it keeps failing, contact us on{' '}
              <a className="underline" href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer">WhatsApp</a> with your name and date.
            </p>
          )}
        </div>
      ) : (
        <dl className="bg-gray-50 rounded-xl p-6 text-left space-y-3">
          <div className="flex justify-between gap-4">
            <dt className="text-gray-600">Booking reference</dt>
            <dd className="font-mono font-semibold" data-testid="booking-reference">
              {record.reference}
            </dd>
          </div>
          {record.service && (
            <div className="flex justify-between gap-4">
              <dt className="text-gray-600">Service</dt>
              <dd className="font-medium">{record.service}</dd>
            </div>
          )}
          {record.date && (
            <div className="flex justify-between gap-4">
              <dt className="text-gray-600">Appointment</dt>
              <dd className="font-medium">{record.date} {record.timeSlot}</dd>
            </div>
          )}
          {status !== BOOKING_STATUS.CONFIRMED && (
            <div className="flex justify-between gap-4">
              <dt className="text-gray-600">{status === BOOKING_STATUS.EXPIRED ? 'Hold expired' : 'Hold expires'}</dt>
              <dd className="font-medium" data-testid="booking-expiry">{formatKL(record.expiresAt)}</dd>
            </div>
          )}
        </dl>
      )}

      {status === BOOKING_STATUS.HELD && (
        <p className="text-sm text-gray-700">
          We will confirm your slot. Until then it is held for you. For changes, contact us on{' '}
          <a className="underline" href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer">WhatsApp</a>.
        </p>
      )}
      {status === BOOKING_STATUS.EXPIRED && <p className="text-sm text-gray-700">The hold ended before we confirmed it. Please book again.</p>}

      <div className="flex flex-col sm:flex-row justify-center gap-3">
        {unknown && (
          <button type="button" className="btn" onClick={onRetry} disabled={retrying}>
            {retrying ? 'Retrying...' : 'Retry'}
          </button>
        )}
        {failed && !unknown && (
          <button type="button" className="btn" onClick={onEdit}>Edit details</button>
        )}
        {!failed && (
          <button type="button" className="btn btn-outline" onClick={onNewBooking}>
            {status === BOOKING_STATUS.EXPIRED ? 'Book again' : 'Make another booking'}
          </button>
        )}
      </div>
    </section>
  );
}
