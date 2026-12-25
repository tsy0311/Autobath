import React from 'react';
import { todaySchedule, actionQueue, revenueBreakdown, shopDate } from '../utils/dashboardModel';

export const REVENUE_LABEL = 'mock: payment status not verified';
const money = (n) => new Intl.NumberFormat('en-MY', { style: 'currency', currency: 'MYR' }).format(n);
const hhmm = (ms) => new Date(ms).toLocaleTimeString('en-MY', { timeZone: 'Asia/Kuala_Lumpur', hour: '2-digit', minute: '2-digit', hour12: false });

const Panel = ({ id, title, children }) => (
  <section aria-labelledby={id} className="bg-white rounded-xl shadow p-4 sm:p-6">
    <h3 id={id} className="text-lg font-bold text-gray-800 mb-3">{title}</h3>
    {children}
  </section>
);

const Empty = ({ children }) => <p className="text-gray-600">{children}</p>;

function Table({ caption, head, rows }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>{head.map((h) => <th key={h} scope="col" className="py-1 pr-3 font-semibold">{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-t">
              {r.cells.map((c, i) => (i === 0 ? <th key={i} scope="row" className="py-1 pr-3 font-medium">{c}</th> : <td key={i} className="py-1 pr-3">{c}</td>))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Owner view. Mock-only for now: it takes data as props and calls nothing.
export default function OwnerDashboard({ bookings, ledger, now = Date.now(), dataLabel = 'Mock data: not connected to live bookings or payments' }) {
  const schedule = todaySchedule(bookings, now);
  const { confirm, rebook } = actionQueue(bookings, now);
  const rev = revenueBreakdown(ledger);
  const revRows = [
    ['Service', rev.service],
    ['Retail', rev.retail],
  ];

  return (
    <div className="space-y-6">
      <p role="note" className="rounded bg-yellow-300 px-3 py-2 font-semibold text-black">{dataLabel}</p>

      <Panel id="od-schedule" title={`Today's bay schedule (${shopDate(now)})`}>
        {schedule.length === 0 ? (
          <Empty>No bookings today.</Empty>
        ) : (
          <Table
            caption="Bookings on the single bay today, in start order"
            head={['Time', 'Customer', 'Service', 'State']}
            rows={schedule.map((b) => ({ key: b.id, cells: [`${b.time_slot} to ${b.end_time}`, b.customer_name, b.service_name, b.state] }))}
          />
        )}
      </Panel>

      <Panel id="od-holds" title="Upcoming and expiring holds">
        {confirm.length === 0 ? (
          <Empty>No live holds.</Empty>
        ) : (
          <Table
            caption="Pending holds, soonest expiry first"
            head={['Appointment', 'Customer', 'Hold ends', 'Flag']}
            rows={confirm.map((b) => ({
              key: b.id,
              cells: [
                `${b.date} ${b.time_slot}`,
                b.customer_name,
                b.expires_at ? hhmm(Date.parse(b.expires_at)) + ` (${Math.max(b.minutesLeft, 0)} min left)` : 'No expiry recorded',
                !b.expires_at ? 'Legacy hold' : b.expiringSoon ? 'Expiring soon' : '',
              ],
            }))}
          />
        )}
      </Panel>

      <Panel id="od-queue" title="Confirmation and rebook queue">
        <h4 className="font-semibold mb-1">To confirm ({confirm.length})</h4>
        {confirm.length === 0 ? <Empty>Nothing waiting for a yes.</Empty> : (
          <ul className="list-disc pl-5 mb-3">
            {confirm.map((b) => <li key={b.id}>{b.customer_name}: {b.date} {b.time_slot}</li>)}
          </ul>
        )}
        <h4 className="font-semibold mb-1">To rebook, hold lapsed ({rebook.length})</h4>
        {rebook.length === 0 ? <Empty>No lapsed holds.</Empty> : (
          <ul className="list-disc pl-5">
            {rebook.map((b) => <li key={b.id}>{b.customer_name}: wanted {b.date} {b.time_slot}</li>)}
          </ul>
        )}
      </Panel>

      <Panel id="od-revenue" title="Revenue">
        <p className="mb-2 font-semibold" data-testid="revenue-label">{REVENUE_LABEL}</p>
        <Table
          caption="Revenue split into paid and confirmed, unpaid, and cancelled, for services and retail"
          head={['', 'Paid / confirmed', 'Unpaid', 'Cancelled (not revenue)']}
          rows={revRows.map(([name, r]) => ({ key: name, cells: [name, money(r.paidConfirmed), money(r.unpaid), money(r.cancelled)] }))}
        />
      </Panel>
    </div>
  );
}
