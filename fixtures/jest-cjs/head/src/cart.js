function canCheckout(total, limit) {
  if (total > limit) {
    logger.warn("order over limit");
    return false;
  }
  return true;
}

const logger = { warn: () => {} };

module.exports = { canCheckout };
