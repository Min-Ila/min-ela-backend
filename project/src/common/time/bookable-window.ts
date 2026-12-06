export function isFutureBookableWindow(
  window: { startAt: string; endAt: string },
  now: Date,
): boolean {
  const start = Date.parse(window.startAt);
  return start > now.getTime() && Date.parse(window.endAt) > start;
}
