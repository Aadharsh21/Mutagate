export function Badge({ count }) {
  return <span className="badge">{count}</span>;
}

export function isBusy(count) {
  return false;
}
