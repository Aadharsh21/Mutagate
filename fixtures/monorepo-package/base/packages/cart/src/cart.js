import { LIMIT } from "../../../shared/limits.js";

export function canCheckout(total) {
  return total <= LIMIT;
}
