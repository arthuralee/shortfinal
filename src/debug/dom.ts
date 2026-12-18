export function $<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text?: string | null,
  className?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function setFacts(target: string, entries: string[][]) {
  $(target).replaceChildren(
    ...entries.map(([label, value]) => {
      const pair = element('div');
      pair.append(element('dt', label), element('dd', value));
      return pair;
    }),
  );
}
