export function discount(total, member) {
  if (member && total > 100) return total * 0.9;
  return total;
}
