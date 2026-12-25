import React, { useMemo } from 'react';
import OwnerDashboard from '../components/OwnerDashboard';
import { buildMockDashboardData } from '../mocks/dashboardFixture';

// Only routed in mock mode (see App.js). Never touches auth or the database.
export default function MockOwnerDashboard() {
  const now = useMemo(() => Date.now(), []);
  const { bookings, ledger } = useMemo(() => buildMockDashboardData(now), [now]);
  return (
    <main className="container mx-auto px-4 py-6">
      <h1 className="text-2xl font-bold mb-4">Owner dashboard (mock)</h1>
      <OwnerDashboard bookings={bookings} ledger={ledger} now={now} />
    </main>
  );
}
