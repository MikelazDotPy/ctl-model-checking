const operators = new Set(["EX", "AX", "EF", "AF", "EG", "AG", "E", "A", "U", "~", "&", "|", "=>"]);
const namePattern = /^[\p{L}\p{N}_]+$/u;
const lineBreak = /\r\n|[\n\r\v\f\x1c-\x1e\u0085\u2028\u2029]/;

export function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

export function paintFormula(node, formula) {
  const fragment = document.createDocumentFragment();
  for (const token of formula.match(/=>|[\p{L}\p{N}_]+|\s+|./gu) ?? []) {
    let style;
    if (operators.has(token)) style = "operator";
    else if (token === "0" || token === "1") style = "literal";
    else if (namePattern.test(token)) style = "state";
    else if (token === "(" || token === ")") style = "delimiter";
    fragment.append(style ? element("span", "ctl-token-" + style, token) : token);
  }
  node.replaceChildren(fragment);
}

function expandedSet(values) {
  return values.length ? "{\n    " + values.join(",\n    ") + "\n}" : "{}";
}

function removeButton(label, remove) {
  const button = element("button", "ctl-remove-item");
  const icon = element("span", "ctl-icon-close");
  icon.setAttribute("aria-hidden", "true");
  button.append(icon);
  button.type = "button";
  button.setAttribute("aria-label", label);
  button.addEventListener("click", remove);
  return button;
}

function searchName(value) {
  return value.trim().toLocaleLowerCase("ru").replace(/[\s_]+/gu, " ").replaceAll("ё", "е");
}

function transitionState(name) {
  const label = element("span", "ctl-transition-state");
  for (const [index, word] of name.split("_").entries()) {
    if (index) label.append("_", element("wbr"));
    label.append(word);
  }
  return label;
}

class StatePicker {
  constructor(field, popupLayer) {
    this.field = field;
    this.input = field.querySelector("input");
    this.trigger = field.querySelector("button");
    this.menu = element("div", "ctl-combobox-menu");
    this.list = element("ul");
    this.empty = element("p", "ctl-combobox-empty");
    this.options = [];
    this.active = -1;

    this.list.id = this.input.id + "-options";
    this.list.setAttribute("role", "listbox");
    this.list.setAttribute("aria-label", this.input.getAttribute("aria-label"));
    this.empty.setAttribute("role", "status");
    this.menu.hidden = true;
    this.menu.append(this.list, this.empty);
    popupLayer.append(this.menu);
    this.input.setAttribute("role", "combobox");
    this.input.setAttribute("aria-autocomplete", "list");
    for (const control of [this.input, this.trigger]) {
      control.setAttribute("aria-controls", this.list.id);
      control.setAttribute("aria-expanded", "false");
    }

    this.reposition = () => this.position();
    this.input.addEventListener("input", () => this.open());
    this.input.addEventListener("click", () => {
      if (this.menu.hidden) this.openForCurrentValue();
    });
    this.input.addEventListener("blur", () => this.close());
    this.input.addEventListener("keydown", (event) => this.onKeydown(event));
    this.trigger.addEventListener("mousedown", (event) => event.preventDefault());
    this.trigger.addEventListener("click", () => {
      const closed = this.menu.hidden;
      this.input.focus();
      if (closed) this.openForCurrentValue();
      else this.close();
    });
    this.menu.addEventListener("mousedown", (event) => {
      if (event.target !== this.menu) event.preventDefault();
    });
    this.list.addEventListener("click", (event) => {
      const option = event.target.closest('[role="option"]');
      if (option) this.select(option);
    });
  }

  setOptions(options, disabled = false) {
    this.close();
    this.options = options;
    this.input.disabled = disabled;
    this.trigger.disabled = disabled;
  }

  openForCurrentValue() {
    this.open(this.options.some(({ name }) => name === this.input.value) ? "" : this.input.value);
  }

  open(query = this.input.value) {
    const filter = searchName(query);
    const matches = this.options.filter(({ searchable }) => searchable.includes(filter));
    const fragment = document.createDocumentFragment();
    matches.forEach(({ name }, index) => {
      const option = element("li", "ctl-combobox-option", name);
      option.id = `${this.list.id}-${index}`;
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", "false");
      fragment.append(option);
    });
    this.clearActive();
    this.list.replaceChildren(fragment);
    this.empty.hidden = matches.length > 0;
    this.empty.textContent = this.options.length ? "Совпадений нет" : "Список состояний пока пуст";
    this.menu.scrollTop = 0;
    if (this.menu.hidden) {
      this.menu.hidden = false;
      this.input.setAttribute("aria-expanded", "true");
      this.trigger.setAttribute("aria-expanded", "true");
      window.addEventListener("scroll", this.reposition, true);
      window.addEventListener("resize", this.reposition);
      window.visualViewport?.addEventListener("resize", this.reposition);
      window.visualViewport?.addEventListener("scroll", this.reposition);
    }
    this.position();
  }

  position() {
    const anchor = this.field.getBoundingClientRect();
    const panel = this.field.closest(".ctl-visual-editor").getBoundingClientRect();
    const top = window.visualViewport?.offsetTop ?? 0;
    const bottom = top + (window.visualViewport?.height ?? window.innerHeight);
    const below = bottom - anchor.bottom - 10;
    const above = anchor.top - top - 10;
    if (anchor.top >= Math.min(panel.bottom, bottom) || anchor.bottom <= Math.max(panel.top, top)) {
      this.close();
      return;
    }

    const viewportWidth = document.documentElement.clientWidth;
    const width = Math.min(Math.max(244, anchor.width), viewportWidth - 16);
    const upwards = below < 180 && above > below;
    this.menu.style.width = `${width}px`;
    this.menu.style.left = `${Math.max(8, Math.min(anchor.left, viewportWidth - width - 8))}px`;
    this.menu.style.maxHeight = `${Math.max(0, Math.min(236, upwards ? above : below))}px`;
    this.menu.style.top = upwards ? "auto" : `${anchor.bottom + 5}px`;
    this.menu.style.bottom = upwards ? `${window.innerHeight - anchor.top + 5}px` : "auto";
  }

  clearActive() {
    this.list.children[this.active]?.setAttribute("aria-selected", "false");
    this.input.removeAttribute("aria-activedescendant");
    this.active = -1;
  }

  close() {
    if (this.menu.hidden) return;
    this.menu.hidden = true;
    this.input.setAttribute("aria-expanded", "false");
    this.trigger.setAttribute("aria-expanded", "false");
    this.clearActive();
    window.removeEventListener("scroll", this.reposition, true);
    window.removeEventListener("resize", this.reposition);
    window.visualViewport?.removeEventListener("resize", this.reposition);
    window.visualViewport?.removeEventListener("scroll", this.reposition);
  }

  select(option) {
    this.input.value = option.textContent;
    this.input.dispatchEvent(new Event("change", { bubbles: true }));
    this.close();
  }

  onKeydown(event) {
    if (event.isComposing || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === "Escape" && !this.menu.hidden) {
      event.preventDefault();
      this.close();
    } else if (event.key === "Enter" && this.active >= 0) {
      event.preventDefault();
      this.select(this.list.children[this.active]);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (this.menu.hidden) this.openForCurrentValue();
      if (this.menu.hidden || !this.list.children.length) return;
      const last = this.list.children.length - 1;
      const down = event.key === "ArrowDown";
      const current = this.active < 0 && !down ? this.list.children.length : this.active;
      const next = Math.max(0, Math.min(last, current + (down ? 1 : -1)));
      this.clearActive();
      this.active = next;
      const option = this.list.children[next];
      option.setAttribute("aria-selected", "true");
      this.input.setAttribute("aria-activedescendant", option.id);
      option.scrollIntoView({ block: "nearest" });
    }
  }
}

const listFields = {
  states: "Удалить состояние ",
  initialStates: "Исключить из начальных ",
  propositions: "Удалить предикат ",
};

export class VisualModelEditor {
  constructor(panel, popupLayer, onChange) {
    this.panel = panel;
    this.onChange = onChange;
    this.forms = Object.fromEntries([...panel.querySelectorAll("form")].map((form) => [form.dataset.add, form]));
    this.lists = Object.fromEntries([...panel.querySelectorAll("[data-items]")].map((list) => [list.dataset.items, list]));
    this.pickers = [...panel.querySelectorAll("[data-state-picker]")].map((field) => new StatePicker(field, popupLayer));
    this.forms.transitions.addEventListener("submit", (event) => this.addTransition(event));
    for (const field of Object.keys(listFields)) {
      this.forms[field].addEventListener("submit", (event) => this.addName(event, field));
    }
    const clearError = ({ target }) => {
      if (!(target instanceof HTMLInputElement)) return;
      target.setCustomValidity("");
      if (target.form === this.forms.transitions) this.forms.transitions.elements.target.setCustomValidity("");
    };
    panel.addEventListener("input", clearError);
    panel.addEventListener("change", clearError);
    for (const form of Object.values(this.forms)) {
      for (const input of form.querySelectorAll("input")) {
        input.spellcheck = false;
        input.autocapitalize = "off";
        input.autocomplete = "off";
      }
    }
  }

  load(fields) {
    for (const field of Object.keys(listFields)) this[field] = new Set(fields[field]);
    this.transitions = fields.transitions;
    this.labels = new Map(Object.entries(fields.labels).map(([state, values]) => [state, new Set(values)]));
    for (const form of Object.values(this.forms)) {
      form.reset();
      for (const input of form.querySelectorAll("input")) input.setCustomValidity("");
    }
    this.render();
  }

  save() {
    const labeledStates = new Set([...this.states, ...this.labels.keys()]);
    this.onChange([
      "S = " + expandedSet([...this.states]),
      "S0 = " + expandedSet([...this.initialStates]),
      "R = " + expandedSet(this.transitions.map(([source, target]) => `(${source}, ${target})`)),
      "AP = " + expandedSet([...this.propositions]),
      "L = " + expandedSet([...labeledStates].map((state) => `${state}: {${[...(this.labels.get(state) ?? [])].join(", ")}}`)),
    ].join("\n"));
  }

  addName(event, field) {
    event.preventDefault();
    const input = this.forms[field].elements.namedItem("name");
    const typed = input.value.trim();
    const name = field === "initialStates" ? typed.replace(/\s+/gu, "_") : typed;
    if (!namePattern.test(name) || this[field].has(name)) {
      input.setCustomValidity(this[field].has(name) ? "Это имя уже добавлено." : "Используйте буквы, цифры и подчёркивания.");
      input.reportValidity();
      return;
    }

    this[field].add(name);
    if (field === "initialStates") this.states.add(name);
    input.value = "";
    this.render();
    this.save();
    input.focus();
  }

  removeName(field, name) {
    this[field].delete(name);
    if (field === "states") {
      this.initialStates.delete(name);
      this.transitions = this.transitions.filter((pair) => !pair.includes(name));
      this.labels.delete(name);
    } else if (field === "propositions") {
      for (const predicates of this.labels.values()) predicates.delete(name);
    }
    this.render();
    this.save();
    const input = this.forms[field].elements.namedItem("name");
    input.setCustomValidity("");
    input.focus();
  }

  addTransition(event) {
    event.preventDefault();
    const { source, target } = this.forms.transitions.elements;
    const from = source.value.trim().replace(/\s+/gu, "_");
    const to = target.value.trim().replace(/\s+/gu, "_");
    for (const [input, name] of [[source, from], [target, to]]) {
      if (!this.states.has(name)) {
        input.setCustomValidity("Выберите состояние из S.");
        input.reportValidity();
        return;
      }
    }
    if (this.transitions.some(([start, end]) => start === from && end === to)) {
      target.setCustomValidity("Этот переход уже добавлен.");
      target.reportValidity();
      return;
    }
    this.transitions.push([from, to]);
    source.value = from;
    target.value = "";
    this.closePickers();
    this.renderTransitions();
    this.save();
    target.focus();
  }

  chip(value, label, remove) {
    const item = element("li", "ctl-edit-chip");
    item.append(element("span", null, value), removeButton(label, remove));
    return item;
  }

  renderTransitions() {
    const { source, target } = this.forms.transitions.elements;
    this.lists.transitions.replaceChildren(...this.transitions.map(([from, to], index) => {
      const row = element("li", "ctl-transition-row");
      const arrow = element("span", "ctl-transition-arrow");
      arrow.setAttribute("aria-hidden", "true");
      const remove = removeButton(`Удалить переход ${from} → ${to}`, () => {
        this.transitions.splice(index, 1);
        target.setCustomValidity("");
        this.renderTransitions();
        this.save();
        source.focus();
      });
      row.append(transitionState(from), arrow, transitionState(to), remove);
      return row;
    }));
  }

  closePickers() {
    for (const picker of this.pickers) picker.close();
  }

  renderLabels() {
    const labeledStates = new Set([...this.states, ...this.labels.keys()]);
    this.lists.labels.replaceChildren(...[...labeledStates].map((state) => {
      const selected = this.labels.get(state) ?? new Set();
      const knownState = this.states.has(state);
      const row = element("li", "ctl-edit-label-row");
      const heading = element("div", "ctl-edit-label-name", state);
      if (!knownState) {
        heading.append(removeButton("Удалить пометки состояния " + state, () => {
          this.labels.delete(state);
          this.renderLabels();
          this.save();
          this.forms.states.elements.namedItem("name").focus();
        }));
      }
      const predicates = element("div", "ctl-label-options");
      const names = new Set([...this.propositions, ...selected]);
      for (const name of names) {
        const label = element("label", "ctl-label-option");
        const checkbox = element("input");
        checkbox.type = "checkbox";
        checkbox.checked = selected.has(name);
        checkbox.setAttribute("aria-label", `${name} в состоянии ${state}`);
        checkbox.addEventListener("change", () => {
          if (checkbox.checked) selected.add(name);
          else selected.delete(name);
          this.labels.set(state, selected);
          this.save();
        });
        label.append(checkbox, element("span", null, name));
        predicates.append(label);
      }
      if (!names.size) predicates.append(element("span", "ctl-secondary", "Добавьте предикаты в AP."));
      row.append(heading, predicates);
      return row;
    }));
    if (!labeledStates.size) this.lists.labels.append(element("li", "ctl-secondary", "Добавьте состояния в S."));
  }

  render() {
    for (const [field, label] of Object.entries(listFields)) {
      this.lists[field].replaceChildren(...[...this[field]].map((name) =>
        this.chip(name, label + name, () => this.removeName(field, name))
      ));
    }
    const options = [...this.states].map((name) => ({ name, searchable: searchName(name) }));
    for (const picker of this.pickers) picker.setOptions(options, picker.input.name !== "name" && !options.length);
    const { source, target } = this.forms.transitions.elements;
    for (const input of [source, target]) {
      if (!this.states.has(input.value)) input.value = "";
      input.setCustomValidity("");
    }
    this.forms.transitions.querySelector('[type="submit"]').disabled = !options.length;
    this.renderTransitions();
    this.renderLabels();
  }
}

export class VisualFormulaEditor {
  constructor(list, addButton, onChange) {
    this.list = list;
    this.onChange = onChange;
    this.rows = [];
    addButton.addEventListener("click", () => this.addRow(this.rows.length));
  }

  load(value) {
    this.rows = value.split(lineBreak).map((line) => this.makeRow(line));
    this.list.replaceChildren(...this.rows.map(({ item }) => item));
    this.renumber();
  }

  makeRow(value) {
    const item = element("li", "ctl-formula-field");
    const number = element("span", "ctl-formula-number");
    number.setAttribute("aria-hidden", "true");
    const field = element("div", "ctl-formula-input");
    const code = element("code");
    code.setAttribute("aria-hidden", "true");
    const input = element("input");
    input.type = "text";
    input.value = value;
    input.spellcheck = false;
    input.autocomplete = "off";
    input.autocapitalize = "off";
    const row = { item, number, input };
    const scroll = () => { code.style.translate = -input.scrollLeft + "px 0"; };
    const paint = () => { paintFormula(code, input.value); scroll(); };

    input.addEventListener("input", () => { paint(); this.save(); });
    input.addEventListener("scroll", scroll, { passive: true });
    input.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.ctrlKey || event.metaKey || event.isComposing) return;
      event.preventDefault();
      this.addRow(this.rows.indexOf(row) + 1);
    });

    row.remove = removeButton("Удалить формулу", () => {
      const index = this.rows.indexOf(row);
      this.rows.splice(index, 1);
      item.remove();
      if (!this.rows.length) this.addRow(0);
      else {
        this.renumber();
        this.save();
        this.rows[Math.min(index, this.rows.length - 1)].input.focus();
      }
    });
    field.append(code, input);
    item.append(number, field, row.remove);
    paint();
    return row;
  }

  addRow(index) {
    const row = this.makeRow("");
    this.list.insertBefore(row.item, this.rows[index]?.item ?? null);
    this.rows.splice(index, 0, row);
    this.renumber();
    this.save();
    row.input.focus();
  }

  renumber() {
    this.rows.forEach(({ number, input, remove }, index) => {
      number.textContent = index + 1;
      input.setAttribute("aria-label", "Формула " + (index + 1));
      remove.setAttribute("aria-label", "Удалить формулу " + (index + 1));
    });
  }

  mark(active, errors) {
    this.rows.forEach(({ item, input }, index) => {
      item.classList.toggle("is-active", index + 1 === active);
      item.classList.toggle("is-error", errors.has(index + 1));
      input.setAttribute("aria-invalid", String(errors.has(index + 1)));
    });
  }

  save() {
    this.onChange(this.rows.map(({ input }) => input.value).join("\n"));
  }
}
