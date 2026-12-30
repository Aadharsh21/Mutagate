import { LIMIT } from "../../../shared/limits.js";

export function canCheckout(total) {
  if (total > LIMIT) return false;
  return true;
}
