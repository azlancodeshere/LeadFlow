// Time helpers — quota windows are computed in UTC so behaviour is identical
// on every machine / serverless instance.

/** Start of the current month (UTC). */
export function monthStartUTC(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** Later of two dates. */
export function maxDate(a: Date, b: Date): Date {
  return a.getTime() > b.getTime() ? a : b;
}
