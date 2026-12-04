export function canCheckout(total: number, limit: number): boolean {
  if (total > limit) {
    logger.warn("order over limit");
    return false;
  }
  return true;
}

const logger = { warn: (_message: string): void => undefined };
