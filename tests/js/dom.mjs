// The few parts of a browser the cards need, for tests without one. Markup set
// through innerHTML is kept as text, and only made into elements to look in it.

const escaped = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The elements in markup: well formed, as the cards write it. */
function parse(html) {
  const top = new FakeElement();
  let at = top;
  for (const [, end, tag, attributes, alone] of html.matchAll(/<(\/?)([\w-]+)([^>]*?)(\/?)>/g)) {
    if (end) {
      at = at.parentNode;
      continue;
    }
    const element = new FakeElement();
    element.localName = tag;
    for (const [, name, value = ""] of attributes.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) {
      element.setAttribute(name, value);
      if (name === "class") element.className = value;
      if (name === "hidden") element.hidden = true;
      if (name.startsWith("data-")) element.dataset[name.slice(5)] = value;
    }
    at.append(element);
    if (!alone) at = element;
  }
  return top.children;
}

export class FakeElement extends EventTarget {
  isConnected = false;
  localName = "";
  hidden = false;
  dataset = {};
  clientWidth = 0;
  offsetWidth = 0;
  attributes = {};
  parentNode = null;
  children = [];
  #classes = new Set();
  #html = "";
  #parsed = null; // what is written in #html, once asked for
  style = { setProperty: (name, value) => (this.style[name] = value) };
  classList = {
    add: (name) => this.#classes.add(name),
    remove: (name) => this.#classes.delete(name),
    contains: (name) => this.#classes.has(name),
    toggle: (name, on) => (on ? this.#classes.add(name) : this.#classes.delete(name)),
  };

  get className() {
    return [...this.#classes].join(" ");
  }
  set className(names) {
    this.#classes = new Set(names.split(" ").filter(Boolean));
  }
  setAttribute(name, value) {
    this.attributes[name] = `${value}`;
  }
  append(...nodes) {
    for (const node of nodes) {
      node.parentNode = this;
      this.children.push(node);
    }
  }
  replaceChildren(...nodes) {
    this.innerHTML = "";
    this.append(...nodes);
  }
  get innerHTML() {
    return this.#html + this.children.map((child) => child.innerHTML).join("");
  }
  set innerHTML(html) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this.#parsed = null;
    this.#html = html;
  }
  get textContent() {
    return this.innerHTML
      .replace(/<[^>]*>/g, "")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&");
  }
  set textContent(text) {
    this.innerHTML = escaped(text);
  }
  get #inside() {
    this.#parsed ??= parse(this.#html);
    return [...this.#parsed, ...this.children].flatMap((child) => [child, ...child.#inside]);
  }
  /** Only classes and tags, one inside the other, as in ".chips button". */
  querySelectorAll(selector) {
    let found = [this];
    for (const step of selector.split(" ")) {
      const is = (element) =>
        step[0] === "." ? element.classList.contains(step.slice(1)) : element.localName === step;
      found = [...new Set(found.flatMap((element) => element.#inside.filter(is)))];
    }
    return found;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  getBoundingClientRect() {
    return { left: 0, width: this.clientWidth };
  }
  attachShadow() {
    this.shadowRoot = new FakeElement();
    return this.shadowRoot;
  }
}

const settings = Object.assign(new EventTarget(), { matches: false });
const elements = new Map();

/** Puts the stand-ins in place. Call it before loading the cards. */
export function install() {
  globalThis.HTMLElement = FakeElement;
  globalThis.window = globalThis;
  globalThis.matchMedia = () => settings;
  globalThis.IntersectionObserver = class {
    observe() {}
    disconnect() {}
  };
  globalThis.ResizeObserver = globalThis.IntersectionObserver;
  globalThis.customElements = {
    define: (tag, element) => elements.set(tag, element),
    get: (tag) => elements.get(tag),
  };
  globalThis.document = Object.assign(new EventTarget(), {
    hidden: false,
    createElement: (tag) => new (elements.get(tag) ?? FakeElement)(),
    createElementNS: () => new FakeElement(),
  });
}

export function mount(element) {
  element.isConnected = true;
  element.connectedCallback?.();
  return element;
}

export function unmount(element) {
  element.isConnected = false;
  element.disconnectedCallback?.();
}
