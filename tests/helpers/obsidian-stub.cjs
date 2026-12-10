// A stand-in for the `obsidian` module in tests. It holds only what the code under test
// imports; add to it when a change imports more, never ahead of use.
class Plugin {
  constructor(app, manifest) {
    this.app = app;
    this.manifest = manifest;
  }
  onload() {}
  onunload() {}
  // Events registered through the plugin end with it in Obsidian; the stub keeps them in `events`.
  registerEvent(ref) { (this.events ??= []).push(ref); }
}

// The settings tab: records how often the tab was re-rendered (`update`) or its visible and
// disabled predicates were re-evaluated (`refreshDomState`).
class PluginSettingTab {
  constructor(app, plugin) {
    this.app = app;
    this.plugin = plugin;
    this.updates = 0;
    this.refreshes = 0;
  }
  update() { this.updates++; }
  refreshDomState() { this.refreshes++; }
  hide() { this.hidden = (this.hidden ?? 0) + 1; }
}

// A notice records its message in `Notice.shown`; tests clear it with `Notice.shown.length = 0`.
// `Notice.created` records each notice with its duration, every `setMessage` and whether it was hidden.
class Notice {
  constructor(message, duration) {
    Notice.shown.push(message);
    this.message = message;
    this.duration = duration;
    this.messages = [message];
    this.hidden = false;
    Notice.created.push(this);
  }
  setMessage(message) {
    this.message = message;
    this.messages.push(message);
    return this;
  }
  hide() {
    this.hidden = true;
  }
}
Notice.shown = [];
Notice.created = [];

// A desktop app by default; tests set `Platform.isDesktopApp` (and `isMobileApp`) for mobile.
const Platform = { isDesktopApp: true, isMobileApp: false };

// Records every request in `requestUrl.calls`; `requestUrl.respond` (set by a test) answers one:
// it returns { status, headers, arrayBuffer } or throws to simulate a network error.
function requestUrl(params) {
  requestUrl.calls.push(params);
  return Promise.resolve().then(() => requestUrl.respond(params));
}
requestUrl.calls = [];
requestUrl.respond = () => ({ status: 200, headers: {}, arrayBuffer: new ArrayBuffer(0) });

// A dialog: `open()` runs `onOpen`, `close()` runs `onClose`; its buttons come from `Setting`.
class Modal {
  constructor(app) {
    this.app = app;
    this.title = '';
    this.buttons = [];
    this.paragraphs = [];
    this.contentEl = {
      createEl: (tag, options) => { this.paragraphs.push(options?.text); },
      empty: () => { this.emptied = true; },
      modal: this,
    };
  }
  setTitle(title) { this.title = title; return this; }
  open() { Modal.opened.push(this); this.onOpen(); }
  close() { this.onClose(); }
}
Modal.opened = [];

// Only `addButton`, as the dialog uses it: buttons record their text, style and click handlers.
class Setting {
  constructor(containerEl) {
    this.containerEl = containerEl;
  }
  addButton(configure) {
    const button = {
      text: '',
      style: 'default',
      handlers: [],
      setButtonText(text) { button.text = text; return button; },
      onClick(handler) { button.handlers.push(handler); return button; },
      setCta() { button.style = 'cta'; return button; },
      setWarning() { button.style = 'warning'; return button; },
      setDestructive() { button.style = 'destructive'; return button; },
      click() { for (const handler of button.handlers) handler(); },
    };
    this.containerEl.modal.buttons.push(button);
    configure(button);
    return this;
  }
}

// A note file; `instanceof TFile` tells a note from a folder, as in Obsidian.
class TFile {
  constructor(path) {
    this.path = path;
    const name = path.slice(path.lastIndexOf('/') + 1);
    const dot = name.lastIndexOf('.');
    this.extension = dot < 0 ? '' : name.slice(dot + 1);
  }
}

// A folder with its direct children.
class TFolder {
  constructor(path, children = []) {
    this.path = path;
    this.children = children;
  }
}

// The tags of a metadata cache as Obsidian's getAllTags gives them: inline tags (`cache.tags`) and
// the frontmatter `tags` (a list or a comma/space-separated string), each with `#`; null when none.
function getAllTags(cache) {
  const tags = (cache.tags ?? []).map((entry) => entry.tag);
  const front = cache.frontmatter?.tags;
  const names = Array.isArray(front) ? front : typeof front === 'string' ? front.split(/[,\s]+/) : [];
  for (const name of names) if (name) tags.push(name.startsWith('#') ? name : `#${name}`);
  return tags.length > 0 ? tags : null;
}

// The frontmatter aliases as Obsidian 1.15.1's parseFrontMatterAliases gives them: the first key
// `aliases` in any case; a list's strings, or a text as one alias (never split at commas); trimmed,
// non-strings and blanks dropped; `alias` is not read; null when none.
function parseFrontMatterAliases(frontmatter) {
  const key = Object.keys(frontmatter ?? {}).find((name) => name.toLowerCase() === 'aliases');
  const value = key === undefined ? undefined : frontmatter[key];
  const names = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  const aliases = names.filter((name) => typeof name === 'string').map((name) => name.trim()).filter(Boolean);
  return aliases.length > 0 ? aliases : null;
}

// A stand-in for Obsidian's prepareFuzzySearch: `(text) => { score, matches } | null`, higher (less
// negative) is better. Letters of the query must appear in the text in order, case ignored; an
// exact text scores 0, a prefix -1, anything else -2 minus a small penalty for gaps. Query spaces are
// ignored, as the quick switcher splits a query into words.
function prepareFuzzySearch(query) {
  const wanted = query.toLowerCase().replace(/\s+/g, '');
  return (text) => {
    const lower = text.toLowerCase();
    const matches = [];
    let at = 0;
    for (const letter of wanted) {
      const found = lower.indexOf(letter, at);
      if (found < 0) return null;
      matches.push([found, found + 1]);
      at = found + 1;
    }
    const gaps = matches.length === 0 ? 0 : matches[matches.length - 1][0] - matches[0][0] + 1 - matches.length;
    const band = lower === wanted ? 0 : lower.startsWith(wanted) ? -1 : -2;
    return { score: band - gaps / 100, matches };
  };
}

// A heading as Obsidian writes it into a link: the characters a link cannot hold become spaces.
function stripHeadingForLink(heading) {
  return heading.replace(/([:#|^\\\r\n]|%%|\[\[|\]\])/g, ' ').replace(/\s+/g, ' ').trim();
}

// A DOM element as Obsidian extends it, as far as the code under test uses it: `createDiv`,
// `createEl`, `createSpan`, `setText`, `empty`, `before`, `toggle`, the class helpers, `setAttr`,
// `setCssProps`, events (`addEventListener`, and `trigger` for a test), `focus` and `ownerDocument`. `texts()` is
// everything written into it. `fakeElement.focused` is the element that was focused last.
const fakeDocument = { get activeElement() { return fakeElement.focused; } };

function fakeElement(tag = 'div', options = {}) {
  const element = {
    tag,
    cls: options.cls ?? '',
    text: options.text ?? '',
    value: options.value ?? '',
    type: options.type,
    placeholder: options.placeholder,
    title: options.title,
    // The DOM turns every attribute value into text.
    attr: Object.fromEntries(Object.entries(options.attr ?? {}).map(([name, value]) => [name, String(value)])),
    css: {},
    classes: new Set(String(options.cls ?? '').split(/\s+/).filter(Boolean)),
    children: [],
    parent: null,
    shown: true,
    siblingsBefore: [],
    handlers: {},
    createDiv: (childOptions) => element.createEl('div', childOptions),
    createSpan: (childOptions) => element.createEl('span', childOptions),
    createEl(childTag, childOptions) {
      const child = fakeElement(childTag, childOptions);
      child.parent = element;
      element.children.push(child);
      return child;
    },
    setText(text) { element.text = text; },
    empty() { element.children.splice(0); element.text = ''; },
    remove() {
      if (!element.parent) return;
      const at = element.parent.children.indexOf(element);
      if (at >= 0) element.parent.children.splice(at, 1);
      element.parent = null;
    },
    before(...nodes) { element.siblingsBefore.push(...nodes); },
    toggle(show) { element.shown = show; },
    addClass(...names) { for (const name of names) element.classes.add(name); element.cls = [...element.classes].join(' '); },
    removeClass(...names) { for (const name of names) element.classes.delete(name); element.cls = [...element.classes].join(' '); },
    toggleClass(name, on) { if (on) element.addClass(name); else element.removeClass(name); },
    hasClass: (name) => element.classes.has(name),
    setAttr(name, value) { if (value === null) delete element.attr[name]; else element.attr[name] = String(value); },
    getAttr: (name) => element.attr[name] ?? null,
    setCssProps(props) { Object.assign(element.css, props); },
    addEventListener(type, handler) { (element.handlers[type] ??= []).push(handler); },
    removeEventListener(type, handler) { element.handlers[type] = (element.handlers[type] ?? []).filter((held) => held !== handler); },
    /** Runs the listeners of an event as the browser would; returns the event object (`defaultPrevented` tells). */
    trigger(type, extra = {}) {
      const event = { type, target: element, defaultPrevented: false, preventDefault() { event.defaultPrevented = true; }, stopPropagation() {}, ...extra };
      for (const handler of [...(element.handlers[type] ?? [])]) handler(event);
      return event;
    },
    focus() { fakeElement.focused = element; },
    /** The document, as far as `activeElement` (the element focused last). */
    ownerDocument: fakeDocument,
    /** A fixed box, so code that places something at an element gets numbers. */
    getBoundingClientRect: () => ({ left: 10, top: 20, right: 110, bottom: 50, width: 100, height: 30 }),
    contains: (node) => node === element || element.children.some((child) => child.contains(node)),
    /** `querySelector` for one class selector (`.name`) only. */
    querySelector(selector) {
      if (!/^\.[\w-]+$/.test(selector)) throw new Error(`fake querySelector: unsupported selector ${selector}`);
      return element.all().find((child) => child.hasClass(selector.slice(1))) ?? null;
    },
    /** Every descendant, depth first. */
    all: () => element.children.flatMap((child) => [child, ...child.all()]),
    texts: () => [element.text, ...element.children.flatMap((child) => child.texts())].filter(Boolean),
  };
  return element;
}
fakeElement.focused = null;

// An ItemView: a container with a header and a content element (`contentEl`), the registered cleanups
// and events, and a leaf. `close()` runs `onClose` and then the registered cleanups, as Obsidian does.
class ItemView {
  constructor(leaf) {
    this.leaf = leaf;
    this.app = leaf.app;
    this.containerEl = fakeElement();
    this.containerEl.createDiv({ cls: 'view-header' });
    this.contentEl = this.containerEl.createDiv({ cls: 'view-content' });
    this.registered = [];
    this.events = [];
  }
  register(cleanup) { this.registered.push(cleanup); }
  registerEvent(ref) { this.events.push(ref); }
  getState() { return {}; }
  async setState() {}
  async onOpen() {}
  async onClose() {}
  async open() { await this.onOpen(); }
  async close() {
    await this.onClose();
    for (const cleanup of this.registered.splice(0)) cleanup();
  }
}

function setIcon(element, icon) { element.icon = icon; }

// A menu: items with a title and a click callback; `showAtMouseEvent` and `showAtPosition` record it in `Menu.shown`.
class Menu {
  constructor() { this.items = []; }
  addItem(configure) {
    const item = {
      title: '',
      callback: null,
      setTitle(title) { item.title = title; return item; },
      setIcon(icon) { item.icon = icon; return item; },
      onClick(callback) { item.callback = callback; return item; },
      click() { item.callback?.({}); },
    };
    configure(item);
    this.items.push(item);
    return this;
  }
  addSeparator() { return this; }
  showAtMouseEvent(event) { this.at = { event }; Menu.shown.push(this); return this; }
  showAtPosition(position) { this.at = { position }; Menu.shown.push(this); return this; }
}
Menu.shown = [];

// The modifier test of Obsidian: a new tab when Ctrl (or Cmd on a Mac) is held.
const Keymap = { isModEvent: (event) => (event && (event.ctrlKey || event.metaKey) ? 'tab' : false) };

// A drop-down over a `<select>`: options with `disabled`, a value, and the change handler (`changed(value)` runs it).
class DropdownComponent {
  constructor(containerEl) {
    this.selectEl = containerEl.createEl('select');
    // As on a real <select>: the options in order, live.
    Object.defineProperty(this.selectEl, 'options', { get: () => this.selectEl.children.filter((child) => child.tag === 'option') });
    this.handler = null;
    DropdownComponent.created.push(this);
  }
  addOption(value, display) {
    const option = this.selectEl.createEl('option', { value, text: display });
    option.disabled = false;
    return this;
  }
  setValue(value) { this.selectEl.value = value; return this; }
  getValue() { return this.selectEl.value; }
  setDisabled(disabled) { this.selectEl.disabled = disabled; return this; }
  onChange(handler) { this.handler = handler; return this; }
  /** What a person choosing `value` does. */
  changed(value) { this.selectEl.value = value; this.handler?.(value); }
}
DropdownComponent.created = [];

// A suggestion dialog: the test calls `getSuggestions` as typing does.
class SuggestModal extends Modal {
  constructor(app) {
    super(app);
    this.limit = 100;
    this.emptyStateText = '';
    this.placeholder = '';
    this.modalEl = fakeElement();
    this.resultContainerEl = fakeElement();
    this.closed = false;
  }
  setPlaceholder(placeholder) { this.placeholder = placeholder; }
  open() { SuggestModal.opened.push(this); this.onOpen?.(); }
  close() { this.closed = true; this.onClose?.(); }
}
SuggestModal.opened = [];

module.exports = { ItemView, setIcon, Menu, Keymap, DropdownComponent, stripHeadingForLink, SuggestModal, fakeElement, parseFrontMatterAliases, prepareFuzzySearch, TFile, TFolder, getAllTags, Plugin, PluginSettingTab, Notice, Platform, requestUrl, Modal, Setting };
