export function bookingWindow(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kuala_Lumpur', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(now);
  const value = (type) => parts.find((part) => part.type === type).value;
  const today = `${value('year')}-${value('month')}-${value('day')}`;
  const max = new Date(today + 'T00:00:00Z');
  max.setUTCDate(max.getUTCDate() + 60);
  return { today, max: max.toISOString().slice(0, 10) };
}

export function isBookableDate(date, now = new Date()) {
  const { today, max } = bookingWindow(now);
  return date >= today && date <= max;
}
