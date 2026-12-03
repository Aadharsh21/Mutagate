export function pay(amount) {
  console.log("paying", amount + 1);
  logger.info(`amount ${amount > 0 ? "ok" : "bad"}`);
  return amount * 2;
}

const logger = { info: () => {} };
