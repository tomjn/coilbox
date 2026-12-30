// The page that a picture is built on, and the labels on it.
export const stage = () => document.getElementById("stage");
export function label(text, x, y, cls = "") {
  const d = document.createElement("div");
  d.className = `label ${cls}`;
  d.style.left = `${x}px`;
  d.style.top = `${y}px`;
  d.innerHTML = text;
  stage().appendChild(d);
  return d;
}
