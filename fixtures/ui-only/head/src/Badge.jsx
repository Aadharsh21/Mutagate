export function Badge({ count }) {
  const label = count > 99 ? "99+" : String(count);
  return <span className="badge">{label}</span>;
}

export function isBusy(count) {
  return count > 10;
}
