export const byId = id => document.getElementById(id);

export function append(parent, tag, className, text) {
  const element = document.createElement(tag);
  element.className = className || '';
  if (text != null) element.textContent = text;
  parent.append(element);
  return element;
}
