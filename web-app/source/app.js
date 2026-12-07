import { KripkeGraphView } from "./graph.js";
import { element, paintFormula, VisualFormulaEditor, VisualModelEditor } from "./visual-editors.js";

const root = document.getElementById("ctl-workbench");
const ui = (name) => root.querySelector('[data-ctl="' + name + '"]');
const exampleSeed = document.getElementById("ctl-preview-example");
const isPreview = Boolean(exampleSeed);
const modelKeys = new Set(["S", "S0", "R", "AP", "L"]);
const plural = new Intl.PluralRules("ru");

function readQuantity(number, variants) {
  return number + " " + (variants[plural.select(number)] ?? variants.many);
}

function issueText(issue, line = issue.line) {
  const location = line ? "Строка " + line : "";
  const column = location && issue.column ? ", столбец " + issue.column : "";
  return location + column + (location ? " · " : "") + issue.message;
}

class CodeEditor {
  constructor(name) {
    this.frame = root.querySelector('[data-editor="' + name + '"]');
    this.input = this.frame.querySelector("textarea");
    this.mirror = this.frame.querySelector("pre");
    this.isFormula = name === "formulas";
    this.active = 0;
    this.errors = new Set();
    this.input.addEventListener("scroll", () => this.mirrorScroll(), { passive: true });
    this.input.addEventListener("keydown", (event) => {
      if (
        event.key !== "Tab" || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey ||
        event.isComposing || this.input.readOnly
      ) return;

      event.preventDefault();
      // Use the native edit so Tab can be undone with Ctrl+Z.
      if (document.execCommand?.("insertText", false, "\t")) return;

      const { selectionStart, selectionEnd } = this.input;
      this.input.setRangeText("\t", selectionStart, selectionEnd, "end");
      this.input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  mirrorScroll() {
    this.mirror.style.translate = "0 " + -this.input.scrollTop + "px";
    this.mirror.style.setProperty("--ctl-scroll-x", -this.input.scrollLeft + "px");
  }

  render() {
    const source = this.input.value;
    const marks = this.active + ":" + [...this.errors].join(",");
    if (source === this.previousSource && marks === this.previousMarks) return;
    this.previousSource = source;
    this.previousMarks = marks;

    const painted = document.createDocumentFragment();
    let section = "";
    source.split("\n").forEach((line, index) => {
      const row = element("span", "ctl-code-line");
      const number = index + 1;
      row.classList.toggle("is-active", number === this.active);
      row.classList.toggle("is-error", this.errors.has(number));
      const gutter = element("span", "ctl-line-number", number);
      const text = element("span", "ctl-line-text");

      if (this.isFormula) paintFormula(text, line);
      else {
        for (const match of line.matchAll(/[\p{L}\p{N}_]+|\s+|./gu)) {
          const [part] = match;
          const suffix = line.slice(match.index + part.length);
          let token;
          if (modelKeys.has(part) && /^\s*=/.test(suffix)) {
            section = part;
            token = "key";
          } else if (/^[\p{L}\p{N}_]/u.test(part)) {
            token = section === "AP" || (section === "L" && !/^\s*:/.test(suffix)) ? "literal" : "state";
          } else if (/^[{}(),:=]$/.test(part)) token = "delimiter";
          text.append(token ? element("span", "ctl-token-" + token, part) : part);
        }
      }

      row.append(gutter, text);
      painted.append(row);
    });
    this.mirror.replaceChildren(painted);
    this.mirrorScroll();
  }
}

const modelEditor = new CodeEditor("model");
const formulasEditor = new CodeEditor("formulas");
const editors = [modelEditor, formulasEditor];
const visualModelPanel = ui("visual-model");
const visualFormulasPanel = ui("visual-formulas");
const rawModeButton = ui("raw-mode");
const visualModeButton = ui("visual-mode");
const visualModel = new VisualModelEditor(visualModelPanel, ui("editor-popups"), (value) => {
  modelEditor.input.value = value;
  visualModelSource = value;
  onEditorInput();
});
const visualFormulas = new VisualFormulaEditor(ui("formula-fields"), ui("add-formula"), (value) => {
  formulasEditor.input.value = value;
  visualFormulasSource = value;
  onEditorInput();
});
const checkList = ui("check-list");
const checkRows = new Map();
const runButton = ui("run");
const exampleButton = ui("example");
const clearButton = ui("clear");
const syntax = ui("syntax");
const status = ui("dirty");
const output = ui("report");

let result = null;
let submitted = null;
let pending = false;
let selectedLine = 0;
let outgoing = new Map();
let visualMode = !isPreview;
let visualModelSource = null;
let visualFormulasSource = null;
let visualRequest = null;
let modeIssue = null;

const graph = new KripkeGraphView({
  viewport: ui("viewport"),
  canvas: ui("edges"),
  nodes: ui("nodes"),
  tools: ui("graph-tools"),
  message: ui("graph-message"),
  onSelect: describeState,
});

function editorValues() {
  return { modelText: modelEditor.input.value, formulasText: formulasEditor.input.value };
}

function isDirty() {
  const current = editorValues();
  return submitted && (current.modelText !== submitted.modelText || current.formulasText !== submitted.formulasText);
}

function updateDirty() {
  status.hidden = !isDirty();
}

function setPending(value) {
  pending = value;
  runButton.disabled = value;
  exampleButton.disabled = value;
  clearButton.disabled = value;
  runButton.setAttribute("aria-busy", String(value));
}

function bindColumnResize(grid, separator) {
  const defaultFraction = 0.48;
  let preferredFraction = defaultFraction;
  let visibleFraction = defaultFraction;
  let drag = null;

  function measure() {
    const gutter = separator.offsetWidth;
    if (!gutter) return null;
    const rect = grid.getBoundingClientRect();
    const style = getComputedStyle(grid);
    const paddingLeft = parseFloat(style.paddingLeft);
    const paddingRight = parseFloat(style.paddingRight);
    const width = rect.width - paddingLeft - paddingRight - gutter;
    const minFraction = Math.max(0.24, Math.min(325, width * 0.44) / width);
    return { width, minFraction, origin: rect.left + paddingLeft + gutter / 2 };
  }

  function fit(fraction, { minFraction }) {
    return Math.max(minFraction, Math.min(1 - minFraction, fraction));
  }

  function render(dimensions = measure()) {
    if (!dimensions) return;
    visibleFraction = fit(preferredFraction, dimensions);
    grid.style.setProperty("--ctl-left-fr", visibleFraction + "fr");
    grid.style.setProperty("--ctl-right-fr", (1 - visibleFraction) + "fr");

    const minimum = Math.round(dimensions.minFraction * 100);
    const value = Math.round(visibleFraction * 100);
    separator.setAttribute("aria-valuemin", String(minimum));
    separator.setAttribute("aria-valuemax", String(100 - minimum));
    separator.setAttribute("aria-valuenow", String(value));
    separator.setAttribute("aria-valuetext", "Левая колонка — " + value + "%");
  }

  function resize(fraction, dimensions = measure()) {
    if (!dimensions) return;
    preferredFraction = fit(fraction, dimensions);
    render(dimensions);
  }

  separator.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || drag) return;
    const grip = separator.getBoundingClientRect();
    drag = { id: event.pointerId, offset: event.clientX - (grip.left + grip.width / 2) };
    separator.setPointerCapture(event.pointerId);
    separator.classList.add("is-dragging");
    grid.classList.add("is-resizing");
  });

  function stopDrag() {
    drag = null;
    separator.classList.remove("is-dragging");
    grid.classList.remove("is-resizing");
  }

  window.addEventListener("pointermove", (event) => {
    if (drag?.id !== event.pointerId) return;
    if (event.pointerType === "mouse" && !(event.buttons & 1)) {
      stopDrag();
      return;
    }
    const dimensions = measure();
    if (!dimensions) return;
    const fraction = (event.clientX - drag.offset - dimensions.origin) / dimensions.width;
    resize(fraction, dimensions);
  });
  for (const eventName of ["pointerup", "pointercancel"]) {
    window.addEventListener(eventName, (event) => {
      if (drag?.id === event.pointerId) stopDrag();
    });
  }
  window.addEventListener("blur", stopDrag);

  separator.addEventListener("keydown", (event) => {
    switch (event.key) {
      case "ArrowLeft":
        resize(visibleFraction - 0.035);
        break;
      case "ArrowRight":
        resize(visibleFraction + 0.035);
        break;
      case "Home":
        resize(0);
        break;
      case "End":
        resize(1);
        break;
      default:
        return;
    }
    event.preventDefault();
  });

  separator.addEventListener("dblclick", () => resize(defaultFraction));
  new ResizeObserver(() => render()).observe(grid);
  render();
}

function describeState(state) {
  ui("state-details").hidden = !state;
  if (!state) return;

  ui("state-name").textContent = state.id.replaceAll("_", " ");
  ui("state-initial").textContent = state.initial ? "Да" : "Нет";
  const labels = state.labels.length ? state.labels : ["∅"];
  ui("state-labels").replaceChildren(...labels.map((label) => element("li", null, label)));
  const successors = outgoing.get(state.id);
  ui("state-successors").replaceChildren(...successors.map((name) => element("li", null, name)));
}

function setEditorIssues(error, check) {
  const dirty = isDirty();
  const modelIssue = modeIssue ?? (dirty ? null : error);
  const formulaIssue = dirty ? null : check?.error;

  const modelError = ui("model-error");
  modelError.hidden = !modelIssue;
  modelError.textContent = modelIssue ? issueText(modelIssue) : "";
  const formulaError = ui("formula-error");
  formulaError.hidden = !formulaIssue;
  formulaError.textContent = formulaIssue ? issueText(formulaIssue, check.line) : "";

  modelEditor.input.setAttribute("aria-invalid", String(Boolean(modelIssue)));
  formulasEditor.input.setAttribute("aria-invalid", String(!dirty && Boolean(result?.checks?.some((entry) => entry.error))));
  modelEditor.errors = new Set(modelIssue?.line ? [modelIssue.line] : []);
  formulasEditor.errors = new Set(dirty ? [] : (result?.checks ?? []).filter((entry) => entry.error).map((entry) => entry.line));
  formulasEditor.active = dirty ? 0 : (check?.line ?? 0);
  modelEditor.render();
  formulasEditor.render();
  visualFormulas.mark(formulasEditor.active, formulasEditor.errors);
}

function showConsoleMessage(message, context, isError = false, formula = "") {
  const paragraph = element("p", "ctl-console-message" + (isError ? " is-error" : ""), message);
  if (formula) {
    const code = element("code");
    paintFormula(code, formula);
    paragraph.prepend(code, " · ");
  }
  output.replaceChildren(paragraph);
  if (context) {
    const details = element("pre", "ctl-error-context", context);
    if (formula) paintFormula(details, context);
    output.append(details);
  }
}

function showSelected() {
  const check = result?.checks?.find(({ line }) => line === selectedLine);
  setEditorIssues(result?.modelError, check);
  graph.showSatisfaction(check);
  for (const [line, row] of checkRows) row.setAttribute("aria-pressed", String(line === selectedLine));
  ui("graph-formula").hidden = !check;
  paintFormula(ui("graph-formula-text"), check?.formula ?? "");

  if (result?.modelError) {
    const error = result.modelError;
    showConsoleMessage("Структура Крипке · " + issueText(error), error.context, true);
    return;
  }
  if (!check) {
    showConsoleMessage(result ? "Введите хотя бы одну формулу CTL." : "Задайте структуру Крипке и добавьте формулы.");
    return;
  }
  if (check.error) {
    showConsoleMessage(issueText(check.error, check.line), check.error.context, true, check.formula);
    return;
  }

  const heading = element("p", "ctl-console-heading");
  const formula = element("code");
  paintFormula(formula, check.formula);
  formula.prepend("M ⊨ ");
  heading.append(element("span", "ctl-console-prompt", "❯"), formula);
  heading.firstChild.setAttribute("aria-hidden", "true");
  const satisfying = new Set(check.satisfying);
  const failing = result.model.states.map(({ id }) => id).filter((id) => !satisfying.has(id));
  const rows = element("dl");
  for (const [label, values, tone] of [
    ["Истинна в состояниях", check.satisfying, "is-true"],
    ["Ложна в состояниях", failing, "is-false"],
    ["Ложна в начальных", check.failingInitial, "is-false"],
  ]) {
    const value = element("dd");
    if (values.length) {
      const states = element("ul", "ctl-result-states");
      for (const state of values) states.append(element("li", "ctl-result-state " + tone, state));
      value.append(states);
    } else value.append("∅");
    rows.append(element("dt", null, label), value);
  }
  output.replaceChildren(heading, rows);
}

function renderCheckList(checks) {
  checkRows.clear();
  const items = document.createDocumentFragment();
  for (const check of checks) {
    const row = element("button", "ctl-check-row");
    row.type = "button";
    row.dataset.formulaLine = check.line;

    const formula = element("code", "ctl-check-formula");
    paintFormula(formula, check.formula);
    const verdict = element("span", "ctl-verdict", check.error ? "ошибка" : String(check.holds));
    verdict.classList.toggle("is-error", Boolean(check.error));
    verdict.classList.toggle("is-true", check.holds === true);
    row.append(formula, verdict);

    const item = element("li");
    item.append(row);
    items.append(item);
    checkRows.set(check.line, row);
  }
  checkList.replaceChildren(items);
  ui("checks").hidden = !checks.length;
}

function setResult(response, input, preferredLine) {
  submitted = input;
  result = response;
  const model = result?.model;
  const graphSize = ui("graph-size");
  graphSize.textContent = model
    ? [
        readQuantity(model.states.length, { one: "состояние", few: "состояния", many: "состояний" }),
        readQuantity(model.transitions.length, { one: "переход", few: "перехода", many: "переходов" }),
      ].join(" · ")
    : "";

  outgoing = new Map(model?.states.map(({ id }) => [id, []]));
  for (const [source, target] of model?.transitions ?? []) outgoing.get(source).push(target);
  graph.setModel(model, result?.modelError ? "Исправьте структуру Крипке, чтобы увидеть граф." : "Граф появится после проверки.");

  const checks = result?.checks ?? [];
  selectedLine = checks.find(({ line }) => line === preferredLine)?.line ?? checks[0]?.line ?? 0;
  renderCheckList(checks);

  updateDirty();
  showSelected();
}

async function getJson(url, options) {
  const response = await fetch(url, options);
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error ?? "Не удалось выполнить проверку.");
  return payload;
}

function postJson(url, payload, signal) {
  return getJson(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
}

function emptyEditableModel() {
  return { states: [], initialStates: [], transitions: [], propositions: [], labels: {} };
}

function readEditableModel(modelText, signal) {
  return modelText.trim()
    ? postJson("/api/model", { modelText }, signal)
    : Promise.resolve(emptyEditableModel());
}

function setVisualMode(enabled) {
  visualMode = enabled;
  for (const editor of editors) editor.frame.inert = enabled;
  visualModelPanel.inert = !enabled;
  visualFormulasPanel.inert = !enabled;
  if (!enabled) visualModel.closePickers();
  rawModeButton.setAttribute("aria-pressed", String(!enabled));
  visualModeButton.setAttribute("aria-pressed", String(enabled));
}

function updateVisualFormulas() {
  const source = formulasEditor.input.value;
  if (source !== visualFormulasSource) {
    visualFormulas.load(source);
    visualFormulasSource = source;
  }
}

function cancelVisualRequest() {
  visualRequest?.abort();
  visualRequest = null;
  visualModeButton.removeAttribute("aria-busy");
}

function refreshEditorIssues() {
  const check = result?.checks?.find(({ line }) => line === selectedLine);
  setEditorIssues(result?.modelError, check);
}

function onEditorInput() {
  cancelVisualRequest();
  modeIssue = null;
  updateDirty();
  refreshEditorIssues();
}

async function enterVisualMode() {
  if (visualMode || visualRequest) return;
  const source = modelEditor.input.value;
  const request = new AbortController();
  visualRequest = request;
  modeIssue = null;
  try {
    if (source !== visualModelSource) {
      visualModeButton.setAttribute("aria-busy", "true");
      const fields = await readEditableModel(source, request.signal);
      if (visualRequest !== request || source !== modelEditor.input.value) return;
      if (fields.modelError) {
        modeIssue = fields.modelError;
        return;
      }
      visualModel.load(fields);
      visualModelSource = source;
    }
    updateVisualFormulas();
    setVisualMode(true);
  } catch (error) {
    if (visualRequest === request) {
      modeIssue = { message: error instanceof TypeError ? "Нет связи с локальным сервером проверки." : error.message };
    }
  } finally {
    if (visualRequest === request) {
      visualRequest = null;
      visualModeButton.removeAttribute("aria-busy");
      refreshEditorIssues();
    }
  }
}

function showRequestError(error) {
  const message = error instanceof TypeError
    ? "Нет связи с локальным сервером проверки."
    : error.message;
  showConsoleMessage(message, null, true);
  if (!result) {
    graph.setModel(null, message);
  }
}

function replaceEditorDraft({ modelText, formulasText }, fields) {
  cancelVisualRequest();
  modeIssue = null;
  modelEditor.input.value = modelText;
  formulasEditor.input.value = formulasText;
  for (const { input } of editors) {
    input.setSelectionRange(0, 0);
    input.scrollTop = 0;
    input.scrollLeft = 0;
  }
  if (fields) {
    visualModel.load(fields);
    visualModelSource = modelEditor.input.value;
    visualFormulas.load(formulasEditor.input.value);
    visualFormulasSource = formulasEditor.input.value;
    visualModelPanel.scrollTop = 0;
    visualFormulasPanel.scrollTop = 0;
  }
}

function clearDraft() {
  if (pending || isPreview) return;
  replaceEditorDraft({ modelText: "", formulasText: "" }, emptyEditableModel());
  setResult(null, null);
  const firstInput = visualMode ? visualModelPanel.querySelector('[data-add="states"] input') : modelEditor.input;
  firstInput.focus();
}

async function loadExample() {
  setPending(true);
  try {
    const preset = isPreview ? JSON.parse(exampleSeed.textContent) : await getJson("/api/example");
    const fields = isPreview ? null : await readEditableModel(preset.modelText);
    if (fields?.modelError) throw new Error(fields.modelError.message);
    replaceEditorDraft(preset, fields);
    setVisualMode(visualMode);
    const savedLine = isPreview ? window.openai?.widgetState?.privateContent?.line : null;
    setResult(preset.result, editorValues(), savedLine ?? preset.selectedLine);
  } catch (error) {
    if (!result) setVisualMode(false);
    showRequestError(error);
  } finally {
    for (const editor of editors) {
      editor.input.disabled = false;
      editor.input.readOnly = isPreview;
    }
    setPending(false);
    rawModeButton.disabled = false;
    visualModeButton.disabled = false;
  }
}

async function runCheck() {
  if (pending || isPreview) return;
  const input = editorValues();
  setPending(true);
  try {
    const response = await postJson("/api/check", input);
    setResult(response, input, selectedLine);
  } catch (error) {
    showRequestError(error);
  } finally {
    setPending(false);
  }
}

checkList.addEventListener("click", (event) => {
  const button = event.target.closest("[data-formula-line]");
  if (!button) return;
  selectedLine = Number(button.dataset.formulaLine);
  showSelected();

  if (isPreview) {
    const check = result.checks.find(({ line }) => line === selectedLine);
    window.openai?.setWidgetState?.({
      modelContent: { formula: check.formula },
      privateContent: { line: selectedLine },
    })?.catch(() => {});
  }
});
runButton.addEventListener("click", runCheck);
exampleButton.addEventListener("click", loadExample);
clearButton.addEventListener("click", clearDraft);
ui("help").addEventListener("click", () => syntax.showModal());
rawModeButton.addEventListener("click", () => {
  cancelVisualRequest();
  modeIssue = null;
  setVisualMode(false);
  refreshEditorIssues();
});
visualModeButton.addEventListener("click", enterVisualMode);
for (const code of syntax.querySelectorAll("[data-formula]")) paintFormula(code, code.textContent);

for (const editor of editors) {
  editor.input.addEventListener("input", onEditorInput);
}

root.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !syntax.open && !isPreview) {
    event.preventDefault();
    runCheck();
  }
});

if (isPreview) {
  runButton.hidden = true;
  ui("editor-toolbar").hidden = true;
  window.addEventListener("openai:set_globals", (event) => {
    const line = event.detail?.globals?.widgetState?.privateContent?.line;
    if (!checkRows.has(line)) return;
    selectedLine = line;
    showSelected();
  });
}
bindColumnResize(ui("layout"), ui("splitter"));
loadExample();

