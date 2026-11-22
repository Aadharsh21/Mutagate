export function header(user) {
  const name = user.name.trim();
  const greeting = user.isAdmin ? "Admin " + name : "Hi " + name;
  return "<h1>" + greeting + "</h1>";
}
