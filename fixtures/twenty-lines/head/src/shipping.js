export function shippingCost(weightKg, zone, isMember) {
  if (weightKg <= 0) {
    throw new Error("weight must be positive");
  }
  let cost = 5;
  if (weightKg > 2) {
    cost += (weightKg - 2) * 1.5;
  }
  if (zone === "remote") {
    cost = cost * 2;
  } else if (zone === "local") {
    cost = cost - 2;
  }
  if (isMember && cost > 10) {
    cost = cost * 0.9;
  }
  return Math.round(cost * 100) / 100;
}

export const FREE_SHIPPING_ZONES = ["local"];
export const REMOTE_MULTIPLIER = 2;
