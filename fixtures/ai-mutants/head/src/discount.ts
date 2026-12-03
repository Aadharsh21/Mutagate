export function discount(total: number, isMember: boolean): number {
  if (total < 10) {
    return total;
  }
  console.log("pricing", total);
  const rate = isMember ? 0.1 : 0;
  return total - total * rate; // member price
}
