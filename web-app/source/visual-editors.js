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

  setOptions(options, disabled = false, emptyMessage = "Список состояний пока пуст") {
    this.close();
    this.options = options;
    this.emptyMessage = emptyMessage;
    this.list.replaceChildren();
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
    this.empty.textContent = this.options.length ? "Совпадений нет" : this.emptyMessage;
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
    if (this.input.name === "source") this.input.form.elements.target.focus();
    this.close();
  }

  onKeydown(event) {
    if (event.isComposing || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === "Escape" && !this.menu.hidden) {
      event.preventDefault();
      event.stopPropagation();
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

const reservedAtoms = new Set([...operators, "0", "1"]);
const noFields = () => ({ states: [], initialStates: [], transitions: [], propositions: [], labels: {} });

function identifierLabel(className, identifier, tag = "span") {
  const node = element(tag, className);
  identifier.split("_").forEach((word, i) => {
    if (i) node.append("_", document.createElement("wbr"));
    node.append(word);
  });
  return node;
}

function actionButton(text, fn, className = "") {
  const button = element("button", "ctl-button" + (className ? " " + className : ""), text);
  button.type = "button";
  button.addEventListener("click", fn);
  return button;
}

const editResult = (ok, changed, id, message) => ({ ok, changed, id: id ?? null, message });
const invalidEdit = (message, id) => editResult(false, false, id, message);
const unchangedEdit = (message, id) => editResult(true, false, id, message);

function editNameError(name, noun = "имя") {
  if (!name) return "Введите " + noun + ".";
  if (!namePattern.test(name)) return "В имени допустимы только буквы, цифры и подчёркивания.";
  return "";
}

// Both the five data-entry sections and canvas edit the same model. Keep the forms
// mounted so a graph edit never discards an unfinished name or transition.
export const blankModelText = source => /^[ \t\n\f\r]*$/u.test(source);

// /api/model validates the grammar. This pass only records offsets so edits
// in text mode touch the affected lists and tokens, not the whole document.
function textModelLists(source) {
  const tokens = [...source.matchAll(/[\p{L}\p{N}_]+|[^ \t\n\f\r]/gu)].map(match =>
    ({ text: match[0], start: match.index, end: match.index + match[0].length }));
  let i = 0;
  const fail = () => { throw new Error("Не удалось безопасно изменить текст модели."); };
  const take = expected => {
    const token = tokens[i++];
    if (!token || expected !== undefined && token.text !== expected) fail();
    return token;
  };
  const name = () => {
    const token = take();
    if (!namePattern.test(token.text)) fail();
    return token;
  };
  const list = read => {
    const start = take("{").end;
    const items = [];
    if (tokens[i]?.text !== "}") {
      while (true) {
        const first = i;
        const entry = read();
        items.push({ ...entry, start: tokens[first].start, end: tokens[i-1].end });
        if (tokens[i]?.text !== ",") break;
        take(",");
      }
    }
    const end = take("}").start;
    return { start, end, items };
  };
  const atom = () => ({ id: name() });
  const pair = () => {
    take("("); const from = name(); take(","); const to = name(); take(")");
    return { from, to };
  };
  const label = () => {
    const id = name(); take(":");
    return { id, predicates: list(atom) };
  };
  const sections = Object.fromEntries([["S", atom], ["S0", atom], ["R", pair], ["AP", atom], ["L", label]].map(([key, read]) => {
    take(key); take("=");
    return [key, list(read)];
  }));
  if (i !== tokens.length) fail();
  return sections;
}

// Keep the original order, duplicate set members and the whitespace of
// each retained entry. New members inherit the list's separator.
function rewriteModelList(source, list, expected, project, make) {
  const { start, end, items } = list;
  const body = source.slice(start, end);
  const seen = new Set();
  const first = items[0], last = items.at(-1), previous = items.at(-2);
  const lead = first ? source.slice(start, first.start) : "";
  const tail = last ? source.slice(last.end, end) : "";
  const indent = (first ? lead : body).split("\n").at(-1);
  const multiline = (first ? lead : body).includes("\n");
  const separator = previous ? source.slice(previous.end, last.start)
    : multiline ? ",\n" + indent + (first ? "" : "    ") : ", ";
  let out = "", kept = false;
  items.forEach((entry, index) => {
    const [key, text] = project(entry);
    if (!expected.has(key)) return;
    if (kept) out += source.slice(items[index-1].end, entry.start);
    else out += lead;
    out += text;
    kept = true;
    seen.add(key);
  });
  const additions = [];
  for (const [key, value] of expected) if (!seen.has(key)) additions.push(make(key, value));
  if (!first && additions.length) return multiline
    ? body + "    " + additions.join(separator) + "\n" + indent
    : body + additions.join(separator) + body;
  if (!first) return body;
  if (additions.length) out += (kept ? separator : lead) + additions.join(separator);
  return out + tail;
}

export function modelTextEdits(source, fields, edit) {
  const lists = textModelLists(source);
  const rename = id => edit?.type === "rename-state" && id === edit.id ? edit.to : id;
  const keyed = values => new Map(values.map(value => [value, value]));
  const pairKey = (from, to) => from + "|" + to;
  const names = (list, expected, convert = id => id) => rewriteModelList(
    source, list, keyed(expected), ({ id }) => [convert(id.text), convert(id.text)], id => id
  );
  const transitions = new Map(fields.transitions.map(([from,to]) => [pairKey(from,to), [from,to]]));
  const labels = new Map(Object.entries(fields.labels));
  const next = {
    S: names(lists.S, fields.states, rename),
    S0: names(lists.S0, fields.initialStates, rename),
    R: rewriteModelList(source, lists.R, transitions, entry => {
      const { from, to } = entry;
      const a = rename(from.text);
      const b = edit?.type === "retarget-edge" && from.text === edit.from && to.text === edit.oldTo
        ? edit.to : rename(to.text);
      return [pairKey(a,b), source.slice(entry.start,from.start) + a + source.slice(from.end,to.start)
        + b + source.slice(to.end,entry.end)];
    }, (_, [from,to]) => "(" + from + ", " + to + ")"),
    AP: names(lists.AP, fields.propositions),
    L: rewriteModelList(source, lists.L, labels, entry => {
      const id = rename(entry.id.text);
      return [id, id + source.slice(entry.id.end,entry.predicates.start)
        + names(entry.predicates, labels.get(id) ?? [])
        + source.slice(entry.predicates.end,entry.end)];
    }, (id, values) => id + ": {" + values.join(", ") + "}"),
  };
  return Object.entries(lists).map(([key, { start, end }]) => ({ start, end, text: next[key] }))
    .filter(({ start, end, text }) => text !== source.slice(start, end));
}

export class VisualModelEditor {
  constructor(panel, popupLayer, onChange, confirmAction = async () => false) {
    this.panel = panel;
    this.onChange = onChange;
    this.confirmAction = confirmAction;
    this.revision = 0;
    this.forms = Object.fromEntries([...panel.querySelectorAll("form[data-add]")].map((form) => [form.dataset.add, form]));
    this.lists = Object.fromEntries([...panel.querySelectorAll("[data-items]")].map((list) => [list.dataset.items, list]));
    this.pickers = [...panel.querySelectorAll("[data-state-picker]")].map((field) => new StatePicker(field, popupLayer));
    this.initialPicker = this.pickers.find(({ input }) => input.form === this.forms.initialStates);
    this.inputs = [...panel.querySelectorAll("form[data-add] input")];
    this.formControls = new Map([
      ["add-state", this.forms.states.elements.namedItem("name")],
      ["initial", this.forms.initialStates.elements.namedItem("name")],
      ["source", this.forms.transitions.elements.source],
      ["target", this.forms.transitions.elements.target],
      ["global-predicate", this.forms.propositions.elements.namedItem("name")],
    ]);
    for (const [group, form] of Object.entries(this.forms)) {
      form.noValidate = true;
      const feedback = element("p", "ctl-builder-feedback");
      feedback.id = "ctl-" + group + "-feedback";
      feedback.setAttribute("role", "alert");
      feedback.hidden = true;
      form.append(feedback);
      for (const input of form.querySelectorAll("input")) {
        input.autocomplete = "off";
        input.autocapitalize = "off";
        input.spellcheck = false;
        input.setAttribute("aria-describedby", feedback.id);
      }
      form.addEventListener("input", () => this.clearFeedback(form));
      form.addEventListener("change", () => this.clearFeedback(form));
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        this.closePickers();
        this.clearFeedback(form);
        if (group === "transitions") this.addTransition();
        else this.addName(group, form.elements.namedItem("name"));
      });
    }
    this.load(noFields());
  }

  load(fields) {
    this.revision += 1;
    this.renameEdit?.form.remove();
    this.renameEdit = null;
    this.states = new Set(fields.states);
    this.initialStates = new Set(fields.initialStates);
    this.transitions = new Map();
    for (const [source, target] of fields.transitions) {
      if (!this.transitions.has(source)) this.transitions.set(source, new Set());
      this.transitions.get(source).add(target);
    }
    this.propositions = new Set(fields.propositions);
    this.labels = new Map(Object.entries(fields.labels).map(([name, labels]) => [name, new Set(labels)]));
    this.selected = null;
    this.lastSelection = null;
    this.drafts = new Map();
    this.repeatSource = "";
    for (const form of Object.values(this.forms)) {
      form.reset();
      this.clearFeedback(form);
    }
    if (!this.panel.inert) this.render();
  }

  getFields() {
    return {
      states: [...this.states], initialStates: [...this.initialStates],
      transitions: [...this.transitions].flatMap(([from, targets]) => [...targets].map((to) => [from, to])),
      propositions: [...this.propositions],
      labels: Object.fromEntries([...this.labels].map(([state, values]) => [state, [...values]])),
    };
  }

  save(focusKey, edit) {
    this.revision += 1;
    const fields = this.getFields();
    const text = [
      "S = " + expandedSet(fields.states), "S0 = " + expandedSet(fields.initialStates),
      "R = " + expandedSet(fields.transitions.map(([from, to]) => "(" + from + ", " + to + ")")),
      "AP = " + expandedSet(fields.propositions),
      "L = " + expandedSet(Object.entries(fields.labels).map(([state, names]) => state + ": {" + names.join(", ") + "}")),
    ].join("\n");
    for (const form of Object.values(this.forms)) this.clearFeedback(form);
    if (!this.panel.inert) this.render(focusKey, edit);
    this.onChange(text, fields, edit);
    this.announceSelection();
  }

  announceSelection() {
    if (this.lastSelection === this.selected) return;
    this.lastSelection = this.selected;
    this.panel.dispatchEvent(new CustomEvent("ctl:state-selected", { bubbles: true, detail: { id: this.selected ?? null } }));
  }

  closePickers() {
    for (const picker of this.pickers) picker.close();
  }

  focusControl(key, preventScroll = false) {
    const target = this.controls.get(key);
    if (!target || target.disabled) return false;
    target.focus({ preventScroll });
    return true;
  }

  focusStart() {
    return this.focusControl("add-state");
  }

  pendingField() {
    // After committing A → B, A stays prefilled for A → C. This is not a draft.
    return this.inputs.find((input) => !input.disabled && input.value.trim() &&
      !(input.name === "source" && input.value === this.repeatSource));
  }

  hasPendingInput() {
    return Boolean(this.drafts.size || this.pendingField());
  }

  focusPendingInput() {
    if (this.drafts.size) {
      const { owner } = this.drafts.values().next().value;
      if (this.renameEdit?.id !== owner) this.beginRename(owner);
      if (this.renameEdit) {
        this.fieldError(this.renameEdit.input, "Сохраните новое имя или нажмите Esc, чтобы отменить переименование.");
        return true;
      }
    }
    const input = this.pendingField();
    if (!input) return false;
    this.fieldError(input, "Нажмите «+», чтобы добавить запись, или очистите поле.");
    return true;
  }

  selectState(name, focus = false) {
    if (name != null && !this.states.has(name)) return false;
    if (name !== this.selected) {
      this.selected = name ?? null;
      for (const button of this.lists.states.querySelectorAll("[data-select-state]")) {
        button.setAttribute("aria-pressed", String(button.dataset.selectState === this.selected));
      }
      this.announceSelection();
    }
    if (focus && name != null) this.focusControl("rename-button|" + name);
    return true;
  }

  focusIssue(issue) {
    const message = issue?.message || "";
    if (!this.states.size || /at least one state\b/i.test(message)) return this.focusStart();
    if (/at least one initial state/i.test(message)) return this.focusControl("initial");
    const names = [...message.matchAll(/'([^']+)'/gu)].map((match) => match[1]);
    const state = names.find((name) => this.states.has(name));
    if (state && /without outgoing transitions/i.test(message)) {
      const source = this.controls.get("source");
      if (source.value !== this.repeatSource && source.value.trim()) return this.focusControl("source");
      source.value = this.repeatSource = state;
      return this.focusControl("target");
    }
    if (state && /missing label entries/i.test(message)) return this.focusControl("register-label|" + state);
    if (state && /in the label of/i.test(message)) return this.focusControl("global-predicate");
    return false;
  }

  clearFeedback(form) {
    for (const input of form.querySelectorAll("input[aria-invalid]")) input.removeAttribute("aria-invalid");
    const feedback = form.querySelector(".ctl-builder-feedback");
    feedback.textContent = "";
    feedback.hidden = true;
  }

  fieldError(input, message) {
    input.setAttribute("aria-invalid", "true");
    const error = input.form.querySelector(".ctl-builder-feedback");
    error.textContent = message;
    error.hidden = false;
    input.focus();
  }

  addName(group, input) {
    const value = input.value.trim();
    let result;
    if (group === "states") {
      const names = value.split(/[,;]+/u).map((text) => text.trim()).filter(Boolean);
      result = this.createStates(names);
    } else if (group === "initialStates") {
      const id = value.replace(/\s+/gu, "_");
      result = this.states.has(id)
        ? this.changeModel({ type: "set-initial", id, value: true })
        : this.createStates([id], { initial: true });
    } else {
      result = this.changeModel({ type: "add-predicate", name: value });
    }
    if (!result.changed) return this.fieldError(input, result.message);
    input.value = "";
    input.focus();
  }

  addTransition() {
    const { source, target } = this.forms.transitions.elements;
    const from = source.value.trim().replace(/\s+/gu, "_");
    const to = target.value.trim().replace(/\s+/gu, "_");
    for (const [input, id] of [[source, from], [target, to]]) {
      if (!this.states.has(id)) return this.fieldError(input, "Выберите состояние из S.");
    }
    const result = this.changeModel({ type: "set-edge", from, to, value: true });
    if (!result.changed) return this.fieldError(target, result.message);
    source.value = this.repeatSource = from;
    target.value = "";
    target.focus();
  }

  suggestStateName() {
    // A suggested name should not accidentally adopt dangling references from imported text.
    const taken = new Set([...this.states, ...this.initialStates, ...this.labels.keys(), ...this.transitions.keys()]);
    for (const targets of this.transitions.values()) for (const target of targets) taken.add(target);
    let suffix = 0;
    while (taken.has("s" + suffix)) suffix += 1;
    return "s" + suffix;
  }

  commitEdit(id, message, focusKey, edit) {
    this.save(focusKey, edit); // all views and the raw source receive exactly the same revision
    return editResult(true, true, id, message);
  }

  createStates(names, { from = null, initial = false, canvas = false } = {}) {
    if (from != null && !this.states.has(from)) return invalidEdit("Исходного состояния нет в модели.", from);
    const list = names.map((value) => typeof value === "string" ? value.trim() : "");
    if (!list.length) return invalidEdit("Введите имя состояния.");
    for (const name of list) {
      const problem = editNameError(name, "имя состояния");
      if (problem) return invalidEdit(problem);
      if (this.states.has(name)) return invalidEdit("Состояние «" + name + "» уже существует.", name);
    }
    if (new Set(list).size !== list.length) return invalidEdit("В списке есть одинаковые имена.");
    const first = this.states.size === 0;
    for (const name of list) {
      this.states.add(name);
      if (!this.labels.has(name)) this.labels.set(name, new Set());
      if (from != null) {
        if (!this.transitions.has(from)) this.transitions.set(from, new Set());
        this.transitions.get(from).add(name);
      }
    }
    if (initial || (canvas && first)) this.initialStates.add(list[0]);
    if (canvas) this.selected = list[0];
    const message = from != null ? "Создано состояние и переход " + from + " → " + list[0] + "."
      : list.length > 1 ? "Состояния добавлены." : "Создано состояние «" + list[0] + "».";
    return this.commitEdit(list[0], message);
  }

  // Shared, synchronous atom of an accepted edit. Forms and graph gestures
  // both use these operations; invalid or repeated gestures never publish a model.
  changeModel(edit, focusKey, allowRepair = false) {
    const { type, id, from, oldTo, to, name, value } = edit;
    const commit = (owner, message) => this.commitEdit(owner, message, focusKey, edit);
    if (type === "add-state") return this.createStates([name], { from, canvas: true });
    const stateRequired = ["set-initial", "set-label", "add-label"].includes(type);
    if (stateRequired && !this.states.has(id) && !(allowRepair && !value && type === "set-initial")) return invalidEdit("Такого состояния нет в модели.", id);
    if (["set-initial", "set-edge", "set-label"].includes(type) && typeof value !== "boolean") {
      return invalidEdit("Нужно явно указать, включить или снять отметку.", id ?? from);
    }
    switch (type) {
      case "rename-state": {
        if (!this.states.has(id)) return invalidEdit("Такого состояния нет в модели.", id);
        const next = typeof name === "string" ? name.trim() : "";
        const problem = this.renameError(id, next);
        if (problem) return invalidEdit(problem, id);
        if (next === id) return unchangedEdit("Имя не изменилось.", id);
        this.applyRename(id, next);
        return editResult(true, true, next, "Новое имя: " + next);
      }
      case "set-initial": {
        if (this.initialStates.has(id) === value) return unchangedEdit(value ? "Это состояние уже начальное." : "Это состояние не начальное.", id);
        if (value) this.initialStates.add(id); else this.initialStates.delete(id);
        const message = value ? "Состояние «" + id + "» отмечено как начальное."
          : !this.initialStates.size ? "Начальная отметка снята. Перед проверкой выберите начальное состояние."
          : "Начальная отметка снята.";
        return commit(id, message);
      }
      case "set-edge": {
        const targets = this.transitions.get(from);
        const exists = targets?.has(to) ?? false;
        // The text constructor can remove malformed imported references. The canvas
        // only operates on declared endpoints and never invents a vertex from a drag.
        if ((!this.states.has(from) || !this.states.has(to)) && !(allowRepair && !value && exists)) {
          return invalidEdit("Обе вершины перехода должны существовать в модели.", from);
        }
        const edge = from + " → " + to;
        if (value === exists) return unchangedEdit(value ? "Переход " + edge + " уже есть." : "Такого перехода уже нет.", from);
        if (value) {
          if (!targets) this.transitions.set(from, new Set());
          this.transitions.get(from).add(to);
        } else {
          targets.delete(to);
          if (!targets.size) this.transitions.delete(from);
        }
        return commit(from, (value ? "Добавлен переход " : "Удалён переход ") + edge + ".");
      }
      case "retarget-edge": {
        if (![from, oldTo, to].every((endpoint) => this.states.has(endpoint))) {
          return invalidEdit("Вершины исходного и нового перехода должны существовать в модели.", from);
        }
        const targets = this.transitions.get(from);
        if (!targets?.has(oldTo)) return invalidEdit("Исходного перехода больше нет. Выберите стрелку заново.", from);
        if (to === oldTo) return unchangedEdit("Цель перехода не изменилась.", from);
        if (targets.has(to)) return invalidEdit("Переход " + from + " → " + to + " уже есть. Исходная стрелка сохранена.", from);
        // Keep both validation and replacement atomic. An existing edge is never lost on conflict.
        this.transitions.set(from, new Set([...targets].map((target) => target === oldTo ? to : target)));
        return commit(from, "Переход перенаправлен: " + from + " → " + to + ".");
      }
      case "set-label": {
        const labels = this.labels.get(id);
        const marked = labels?.has(name) ?? false;
        if (!this.propositions.has(name) && !(allowRepair && !value && marked)) {
          return invalidEdit("Сначала объявите этот предикат в AP.", id);
        }
        if (value === marked) return unchangedEdit(value ? "Предикат уже отмечен." : "Предикат уже снят.", id);
        if (!labels) this.labels.set(id, new Set());
        if (value) this.labels.get(id).add(name); else this.labels.get(id).delete(name);
        return commit(id, value ? "Предикат «" + name + "» добавлен в L(" + id + ")."
          : "Предикат «" + name + "» снят с L(" + id + ").");
      }
      case "add-label":
      case "add-predicate": {
        const atom = typeof name === "string" ? name.trim() : "";
        const problem = editNameError(atom, "имя предиката");
        if (problem) return invalidEdit(problem, id);
        if (reservedAtoms.has(atom)) return invalidEdit("«" + atom + "» зарезервировано синтаксисом CTL. Выберите другое имя.", id);
        const local = type === "add-label";
        if (this.propositions.has(atom) && (!local || this.labels.get(id)?.has(atom))) {
          return unchangedEdit(local ? "Предикат «" + atom + "» уже отмечен в этом состоянии." : "Предикат «" + atom + "» уже есть в AP.", id ?? this.selected);
        }
        this.propositions.add(atom);
        if (local) {
          if (!this.labels.has(id)) this.labels.set(id, new Set());
          this.labels.get(id).add(atom);
        }
        return commit(id ?? this.selected, local ? "Предикат «" + atom + "» добавлен в L(" + id + ")."
          : "Предикат «" + atom + "» объявлен в AP.");
      }
      default: return invalidEdit("Неизвестное изменение модели.");
    }
  }

  async applyGraphEdit(edit, canApply = () => !this.panel.inert) {
    if (!canApply()) return invalidEdit("Модель изменилась. Исходный текст сохранён.");
    if (!edit || typeof edit !== "object") return invalidEdit("Не указано изменение модели.");
    if (edit.expectedRevision != null && edit.expectedRevision !== this.revision) {
      return invalidEdit("Модель изменилась. Выберите вершину ещё раз.", edit.id ?? edit.from);
    }
    if (edit.type === "delete-state") return this.deleteState(edit.id, edit.trigger, canApply);
    if (edit.type === "delete-predicate") return this.deletePredicate(edit.name, edit.trigger, canApply);
    return this.changeModel(edit);
  }

  // The same rename form works inside a state chip or on the graph. It
  // remembers its original state, so changing a selection can never rename a different vertex.
  beginRename(id = this.selected, { host = null, onClose = null } = {}) {
    if (!this.states.has(id)) return false;
    const prev = this.renameEdit;
    if (prev?.id === id && prev.host === host) {
      prev.input.focus();
      prev.input.select();
      return true;
    }
    if (prev) this.cancelRename({ focus: false, keepDraft: true });
    if (id !== this.selected) this.selectState(id);
    const key = "rename|" + id;
    const edit = { id, key, host, onClose, trigger: document.activeElement };
    const form = element("form", "ctl-inline-rename");
    form.dataset.add = "rename";
    form.noValidate = true;
    const label = element("label", "ctl-builder-label", "Новое имя состояния");
    const input = element("input");
    input.type = "text";
    input.name = "name";
    input.id = "ctl-state-rename-input";
    input.spellcheck = false;
    input.autocapitalize = "off";
    input.autocomplete = "off";
    input.value = this.drafts.get(key)?.value ?? id;
    input.setAttribute("aria-label", "Новое имя состояния «" + id + "»");
    label.htmlFor = input.id;
    const feedback = element("p", "ctl-builder-feedback");
    feedback.id = "ctl-state-rename-error";
    feedback.setAttribute("role", "alert");
    feedback.hidden = true;
    input.setAttribute("aria-describedby", feedback.id);
    input.addEventListener("input", () => {
      if (input.value === id) this.drafts.delete(key);
      else this.drafts.set(key, { value: input.value, owner: id, kind: "rename" });
      input.removeAttribute("aria-invalid");
      feedback.hidden = true;
      feedback.textContent = "";
    });
    const row = element("div", "ctl-inline-rename-row");
    const save = element("button", "ctl-button ctl-builder-submit", "Сохранить");
    save.type = "submit";
    const cancel = actionButton("Отмена", () => this.cancelRename());
    row.append(input, save, cancel);
    form.append(label, row, feedback);
    form.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      this.cancelRename();
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (this.renameEdit !== edit) return;
      const next = input.value.trim();
      const error = this.renameError(id, next);
      if (error) {
        this.fieldError(input, error);
        return;
      }
      // Clear the session before publishing the new model: the graph may synchronously rebuild.
      this.renameEdit = null;
      this.drafts.delete(key);
      form.remove();
      if (next !== id) this.applyRename(id, next, host ? null : "rename-button|" + next);
      else if (!host) this.render("rename-button|" + id);
      if (host) this.restoreRenameFocus(edit, next, true);
    });
    Object.assign(edit, { form, input });
    this.renameEdit = edit;
    if (host) host.replaceChildren(form);
    else this.render();
    input.focus();
    input.select();
    return true;
  }

  restoreRenameFocus(edit, id, saved) {
    if (edit.onClose) edit.onClose({ id, previousId: edit.id, saved });
    else if (edit.trigger?.isConnected) edit.trigger.focus({ preventScroll: true });
  }

  cancelRename({ host, focus = true, keepDraft = false } = {}) {
    const edit = this.renameEdit;
    if (!edit || (host && edit.host !== host)) return false;
    this.renameEdit = null;
    if (!keepDraft) this.drafts.delete(edit.key);
    edit.form.remove();
    if (!edit.host) this.render(focus ? "rename-button|" + edit.id : null);
    else if (focus) this.restoreRenameFocus(edit, edit.id, false);
    return true;
  }

  renameError(state, next) {
    const problem = editNameError(next, "имя состояния");
    if (problem) return problem;
    if (state === next) return "";
    if (this.states.has(next)) return "Состояние «" + next + "» уже существует. Выберите другое имя.";
    // Keep references coming from text which the constructor could not yet resolve.
    if (this.labels.has(next) || this.initialStates.has(next) || this.transitions.has(next) ||
        [...this.transitions.values()].some((targets) => targets.has(next))) {
      return "В исходном тексте уже есть ссылки на это имя. Сначала исправьте их или укажите другое имя.";
    }
    return "";
  }

  applyRename(state, next, focusKey) {
    const replace = (value) => value === state ? next : value;
    this.states = new Set([...this.states].map(replace));
    this.initialStates = new Set([...this.initialStates].map(replace));
    if (this.labels.has(state)) {
      const labels = this.labels.get(state);
      this.labels.delete(state);
      this.labels.set(next, labels);
    }
    this.transitions = new Map([...this.transitions].map(([from, targets]) => [replace(from), new Set([...targets].map(replace))]));
    for (const [key, draft] of [...this.drafts]) {
      if (draft.owner !== state) continue;
      this.drafts.delete(key);
      this.drafts.set(key.split("|")[0] + "|" + next, { ...draft, owner: next });
    }
    for (const picker of this.pickers) picker.input.value = replace(picker.input.value);
    this.repeatSource = replace(this.repeatSource);
    if (this.selected === state) this.selected = next;
    this.save(focusKey, { type: "rename-state", id: state, to: next });
    this.panel.dispatchEvent(new CustomEvent("ctl:state-renamed", { bubbles: true, detail: { from: state, to: next } }));
  }

  async allowDeletion(title, message, trigger) {
    const revision = this.revision;
    try {
      const confirmed = await this.confirmAction({ title, message, accept: "Удалить", trigger });
      // A late dialog response must never delete from a newer model, even if an ID was reused.
      return confirmed === true && revision === this.revision;
    } catch {
      return false;
    }
  }

  async deleteState(state, trigger, fromGraph = null) {
    if (!this.states.has(state)) return invalidEdit("Такого состояния нет в модели.", state);
    const allowed = await this.allowDeletion("Удалить состояние «" + state + "»?",
      "Будут удалены его разметка и все входящие и исходящие переходы. Другие состояния останутся.", trigger);
    if (!allowed || !this.states.has(state) || (fromGraph ? !fromGraph() : this.panel.inert)) {
      return { ...invalidEdit("Удаление отменено. Модель не изменена.", this.selected), cancelled: true };
    }
    this.states.delete(state);
    this.initialStates.delete(state);
    this.labels.delete(state);
    this.transitions.delete(state);
    for (const [source, targets] of this.transitions) {
      targets.delete(state);
      if (!targets.size) this.transitions.delete(source);
    }
    for (const [key, draft] of this.drafts) if (draft.owner === state) this.drafts.delete(key);
    if (this.renameEdit?.id === state) {
      this.renameEdit.form.remove();
      this.renameEdit = null;
    }
    for (const picker of this.pickers) if (picker.input.value === state) picker.input.value = "";
    if (this.repeatSource === state) this.repeatSource = "";
    if (this.selected === state) this.selected = null;
    return this.commitEdit(this.selected, "Состояние «" + state + "» удалено.", fromGraph ? null : "add-state");
  }

  async deletePredicate(name, trigger, fromGraph = null) {
    if (!this.propositions.has(name)) return invalidEdit("Такого предиката нет в AP.", this.selected);
    const allowed = await this.allowDeletion("Удалить предикат «" + name + "»?",
      "Имя будет удалено из AP и разметки всех состояний. Формулы не изменятся: если в них использовано это имя, исправьте их отдельно.", trigger);
    if (!allowed || !this.propositions.has(name) || (fromGraph ? !fromGraph() : this.panel.inert)) {
      return { ...invalidEdit("Удаление отменено. Модель не изменена.", this.selected), cancelled: true };
    }
    this.propositions.delete(name);
    for (const names of this.labels.values()) names.delete(name);
    return this.commitEdit(this.selected, "Предикат «" + name + "» удалён.", fromGraph ? null : "global-predicate");
  }

  control(key, node) {
    this.controls.set(key, node);
    node.dataset.builderControl = key;
    return node;
  }

  stateChip(name) {
    const chip = element("li", "ctl-edit-chip");
    if (this.renameEdit?.id === name && !this.renameEdit.host) {
      chip.classList.add("is-renaming");
      chip.append(this.renameEdit.form);
      this.control("rename-button|" + name, this.renameEdit.input);
      return chip;
    }
    const button = this.control("rename-button|" + name, identifierLabel("ctl-state-choice", name, "button"));
    button.type = "button";
    button.dataset.selectState = name;
    button.title = "Выделить на графе. Двойной щелчок или F2 — переименовать.";
    button.setAttribute("aria-pressed", String(this.selected === name));
    button.setAttribute("aria-controls", "ctl-graph-panel");
    button.setAttribute("aria-keyshortcuts", "F2");
    button.addEventListener("click", () => this.selectState(this.selected === name ? null : name));
    button.addEventListener("dblclick", () => this.beginRename(name));
    button.addEventListener("keydown", (event) => {
      if (event.key !== "F2" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      this.beginRename(name);
    });
    const remove = removeButton("Удалить состояние " + name, (event) => this.deleteState(name, event.currentTarget));
    chip.append(button, remove);
    return chip;
  }

  renderInitialStates() {
    const choices = [];
    for (const name of this.states) {
      if (!this.initialStates.has(name)) choices.push({ name, searchable: searchName(name) });
    }
    this.initialPicker.setOptions(choices, false, this.states.size
      ? "Все существующие состояния уже начальные. Можно ввести новое имя."
      : "Состояний пока нет. Введите имя нового состояния.");
    this.lists.initialStates.replaceChildren(...[...this.initialStates].map((id) => {
      const item = element("li", "ctl-edit-chip");
      item.append(identifierLabel(null, id), removeButton("Исключить из начальных " + id, () => {
        this.changeModel({ type: "set-initial", id, value: false }, "initial", true);
      }));
      return item;
    }));
  }

  renderChips() {
    this.lists.states.replaceChildren(...[...this.states].map((id) => this.stateChip(id)));
    this.renderInitialStates();
    this.lists.propositions.replaceChildren(...[...this.propositions].map((name) => {
      const item = element("li", "ctl-edit-chip");
      item.append(identifierLabel(null, name), removeButton("Удалить предикат " + name,
        (event) => this.deletePredicate(name, event.currentTarget)));
      return item;
    }));
  }

  renderTransitions() {
    const rows = document.createDocumentFragment();
    for (const [from, targets] of this.transitions) {
      for (const to of targets) {
        const row = element("li", "ctl-transition-row");
        const arrow = element("span", "ctl-transition-arrow");
        arrow.setAttribute("aria-hidden", "true");
        const remove = removeButton("Удалить переход " + from + " → " + to, () => {
          this.changeModel({ type: "set-edge", from, to, value: false }, "source", true);
        });
        row.append(identifierLabel("ctl-transition-state", from), arrow, identifierLabel("ctl-transition-state", to), remove);
        rows.append(row);
      }
    }
    this.lists.transitions.replaceChildren(rows);
  }

  renderLabels() {
    const rows = document.createDocumentFragment();
    for (const id of new Set([...this.states, ...this.labels.keys()])) {
      const row = element("li", "ctl-edit-label-row");
      const heading = identifierLabel("ctl-edit-label-name", id, "div");
      const selected = this.labels.get(id);
      const known = this.states.has(id);
      // Do not silently drop malformed references from text or manufacture missing
      // L entries. Let the user repair them in the same section instead.
      if (!known) {
        heading.append(removeButton("Удалить пометки состояния " + id, () => {
          this.labels.delete(id);
          this.save("add-state");
        }));
      } else if (!selected) {
        heading.append(this.control("register-label|" + id, actionButton("Добавить пустую пометку", () => {
          this.labels.set(id, new Set());
          this.save();
        })));
      }
      const predicates = element("div", "ctl-label-options");
      const names = new Set([...this.propositions, ...(selected ?? [])]);
      for (const name of names) {
        const label = element("label", "ctl-label-option");
        const key = "label|" + id + "|" + name;
        const checkbox = this.control(key, element("input"));
        checkbox.type = "checkbox";
        checkbox.checked = Boolean(selected?.has(name));
        checkbox.disabled = !known;
        checkbox.setAttribute("aria-label", name + " в состоянии " + id);
        checkbox.addEventListener("change", () => {
          const result = this.changeModel({ type: "set-label", id, name, value: checkbox.checked }, key, true);
          if (!result.ok) checkbox.checked = !checkbox.checked;
        });
        label.append(checkbox, identifierLabel(null, name));
        predicates.append(label);
      }
      if (!names.size) predicates.append(element("span", "ctl-secondary", "Добавьте предикаты в AP."));
      row.append(heading, predicates);
      rows.append(row);
    }
    if (!rows.childElementCount) rows.append(element("li", "ctl-secondary", "Добавьте состояния в S."));
    this.lists.labels.replaceChildren(rows);
  }

  render(focusKey, edit) {
    // A single checkbox or edge edit should not rebuild the |S| × |AP| grid.
    // Rebuild it when repairing missing label entries or undeclared predicates.
    if (edit?.type === "set-label" && this.propositions.has(edit.name) &&
        !this.controls.has("register-label|" + edit.id)) {
      const input = this.controls.get("label|" + edit.id + "|" + edit.name);
      if (input) {
        input.checked = edit.value;
        return;
      }
    }
    if (edit?.type === "set-edge" || edit?.type === "retarget-edge" || edit?.type === "set-initial") {
      if (edit.type === "set-initial") this.renderInitialStates();
      else this.renderTransitions();
      if (focusKey) this.focusControl(focusKey, true);
      return;
    }
    const active = document.activeElement;
    const previousKey = this.panel.contains(active) ? active.dataset.builderControl : null;
    this.controls = new Map(this.formControls);
    const options = [...this.states].map((name) => ({ name, searchable: searchName(name) }));
    for (const picker of this.pickers) {
      if (picker !== this.initialPicker) picker.setOptions(options, !options.length);
    }
    this.forms.transitions.querySelector('[type="submit"]').disabled = !options.length;
    this.renderChips();
    this.renderTransitions();
    this.renderLabels();
    if (focusKey || previousKey) this.focusControl(focusKey || previousKey, true);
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

  focusStart() {
    this.rows[0]?.input.focus();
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
