const svgNs = "http://www.w3.org/2000/svg";

export function svg(name, attributes = {}, text) {
  const node = document.createElementNS(svgNs, name);
  for (const [key, value] of Object.entries(attributes))
    node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
}

export function element(name, text, className) {
  const node = document.createElement(name);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function link(source) {
  const node = element("a", source.label);
  node.href = source.url;
  node.target = "_blank";
  node.rel = "noopener noreferrer";
  return node;
}

export function activate(target, action) {
  target.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    action();
  });
}

// ETH amounts from wei strings, to one decimal at most, for drawing only.
export const ethOf = (wei) => Number(BigInt(wei) / 10n ** 14n) / 1e4;
