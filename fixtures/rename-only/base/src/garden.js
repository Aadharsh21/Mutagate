export function listGardens(gardens) {
  return gardens.filter((garden) => garden.size > 0);
}
