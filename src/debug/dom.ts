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

interface AssetItem {
  id: string;
  name: string;
  thumb?: string;
  icon?: string;
  detail?: string;
}
export function addGroup<T extends AssetItem>(
  list: HTMLElement,
  title: string,
  items: T[],
  selected: string | undefined,
  select: (item: T) => void,
) {
  const group = element('div', null, 'asset-group');
  list.append(element('h3', title), group);
  for (const item of items) {
    const button = element('button', null, 'asset-button');
    button.type = 'button';
    button.setAttribute('aria-pressed', String(selected === item.id));
    button.dataset.key = item.id;
    if (item.thumb) {
      const thumbnail = element('img', null, 'thumb');
      thumbnail.src = item.thumb;
      thumbnail.alt = '';
      thumbnail.loading = 'lazy';
      button.append(thumbnail);
    } else {
      const icon = element('span', item.icon, 'thumb thumb-text');
      icon.setAttribute('aria-hidden', 'true');
      button.append(icon);
    }
    const label = element('span');
    label.append(element('span', item.name, 'asset-name'));
    if (item.detail) label.append(element('span', item.detail, 'asset-detail'));
    button.append(label);
    button.addEventListener('click', () => {
      for (const other of list.querySelectorAll('button'))
        other.setAttribute('aria-pressed', String(other === button));
      select(item);
    });
    group.append(button);
  }
}

export function setNotice(id: string, message: string) {
  const notice = $(id);
  notice.textContent = message;
  notice.hidden = !message;
}

export function setImageScale(button: string, scroll: string, actual: boolean) {
  $(button).setAttribute('aria-pressed', String(actual));
  $(scroll).classList.toggle('actual', actual);
  $(scroll).scrollTo(0, 0);
}

export function bindTabs(
  tabs: string[],
  active: () => string,
  onTab: (id: string) => void,
) {
  for (const [index, id] of tabs.entries()) {
    const button = $('tab-' + id);
    button.addEventListener('click', () => {
      if (active() === id) return;
      onTab(id);
    });
    button.addEventListener('keydown', (event) => {
      const target = {
        ArrowLeft: (index + tabs.length - 1) % tabs.length,
        ArrowRight: (index + 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
      }[event.key];
      if (target === undefined) return;
      event.preventDefault();
      const next = $('tab-' + tabs[target]);
      next.focus();
      next.click();
    });
  }
}
