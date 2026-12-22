/** "17:00" at the venue — the same clock the bookings use, wherever this browser is. */
export function venueTime(ms: number): string {
  return new Date(ms).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' });
}
