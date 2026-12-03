export function listPhantoms(phantoms) {
  return phantoms.filter((phantom) => phantom.size > 0);
}
