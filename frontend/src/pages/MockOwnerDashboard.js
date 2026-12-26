import React, { useEffect, useState } from 'react';
import OwnerDashboard from '../components/OwnerDashboard';
import { buildMockDashboardData } from '../mocks/dashboardFixture';

// Only routed in mock mode (see App.js). Never touches auth or the database.
export default function MockOwnerDashboard() {
  // Fixture is built once; only the display clock moves, so holds lapse and the shop day rolls over.
  const [{ bookings, ledger }] = useState(() => buildMockDashboardData(Date.now()));
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);
  return (
    <main className="container mx-auto px-4 py-6">
      <h1 className="text-2xl font-bold mb-4">Owner dashboard (mock)</h1>
      <OwnerDashboard bookings={bookings} ledger={ledger} now={now} />
    </main>
  );
}
