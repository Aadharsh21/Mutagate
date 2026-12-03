export type Item = { price: number; qty: number };

export function subtotal(items: Item[]): number {
  return items.reduce((sum, item) => sum + item.price * item.qty, 0);
}

export function applyCoupon(total: number, code: string | undefined): number {
  if (!code) return total;
  if (code === "SAVE10") return total * 0.9;
  if (code.startsWith("FLAT")) {
    const off = Number(code.slice(4));
    return Number.isFinite(off) ? Math.max(0, total - off) : total;
  }
  return total;
}

const RATES = { CA: 0.0725, TX: 0.0625, NY: 0.04 } as const;

export function taxFor(amount: number, region: keyof typeof RATES): number {
  return Math.round(amount * RATES[region] * 100) / 100;
}

export function splitBill(total: number, people: number): number[] {
  if (people <= 0) throw new Error("people must be positive");
  const cents = Math.round(total * 100);
  const base = Math.floor(cents / people);
  const extra = cents % people;
  return Array.from({ length: people }, (_, i) => (base + (i < extra ? 1 : 0)) / 100);
}

export function loyaltyTier(points: number): "bronze" | "silver" | "gold" {
  if (points >= 1000) return "gold";
  if (points >= 300) return "silver";
  return "bronze";
}
