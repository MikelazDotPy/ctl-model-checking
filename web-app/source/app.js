import { KripkeGraphView } from "./graph.js";
import { blankModelText, element, modelTextEdits, paintFormula, VisualFormulaEditor, VisualModelEditor } from "./visual-editors.js";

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
  // Keep the original API diagnostic for focusIssue; translate common unfinished
  // structures here because their feedback now appears while editing.
  let message = issue.message;
  if (message === "A Kripke structure must contain at least one initial state.") {
    message = "Отметьте хотя бы одно начальное состояние.";
  } else if (message === "A Kripke structure must contain at least one state.") {
    message = "Добавьте хотя бы одно состояние.";
  } else if (message.startsWith("States without outgoing transitions:")) {
    message = "Нет исходящих переходов: " + [...message.matchAll(/'([^']+)'/gu)].map(match => match[1]).join(", ") + ".";
  }
  return location + column + (location ? " · " : "") + message;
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
const visualModel = new VisualModelEditor(visualModelPanel, ui("editor-popups"), (value, fields, edit) => {
  if (visualMode) modelEditor.input.value = value;
  else {
    const input = modelEditor.input;
    const source = input.value;
    if (source !== visualModelSource || source !== snapshotSource || !snapshotFields) {
      throw new Error("Текст изменился. Правка графа не внесена.");
    }
    const top = input.scrollTop, left = input.scrollLeft;
    const undo = edit?.rawUndo;
    const patches = undo?.after === source ? [replacementSpan(source, undo.before)]
      : blankModelText(source) ? [{ start: source.length, end: source.length, text: value }]
        : modelTextEdits(source, fields, edit);
    for (const { start, end, text } of patches.reverse()) input.setRangeText(text, start, end, "preserve");
    input.scrollTop = top;
    input.scrollLeft = left;
    value = input.value;
  }
  visualModelSource = value;
  updateDraftGraph(fields, value);
  onEditorInput();
}, confirmEditorAction);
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
let autoCheckTimer = 0;
let checkRequest = null;
let selectedLine = 0;
let visualMode = !isPreview;
let visualModelSource = null;
let visualFormulasSource = null;
let visualRequest = null;
let modeIssue = null;
let lastFailure = null;
let focusAfterDialog = null;
let focusAfterPending = null;
let summaryText = "";
let errorCount = 0;
let editVersion = 0;
let paintFrame = 0;
let draftNotice = "";
let snapshotSource = null;
let snapshotFields = null;
let draftGraph = null;
const hiddenEdgesNote = "Переходы к необъявленным состояниям не показаны. Проверьте разделы S и R.";
let draftGraphNote = "";
let rawModelIssue = null;
let draftGraphTimer = 0;
let draftGraphRequest = null;
let displayedGraph;
let displayedMessage = "";
let displayedCheck;
const graphMenu = ui("graph-menu");
const graphMenuBody = ui("graph-menu-body");
const graphMenuTitle = ui("graph-menu-title");
const addGraphButton = ui("graph-add-state");
const graphActionsButton = ui("graph-actions");
const graphEditStatus = ui("graph-edit-status");
let menuSession = null;
let graphFeedbackTimer = 0;
let retarget = null;
let connectionRevision = null;
const replaceDialog = ui("replace-dialog");
const replaceCancel = ui("replace-cancel");

const runLabel = ui("run-label");
const checksSummary = ui("checks-summary");
status.setAttribute("role", "status");
status.setAttribute("aria-atomic", "true");
runButton.setAttribute("aria-keyshortcuts", "Control+Enter Meta+Enter");

const graph = new KripkeGraphView({
  viewport: ui("viewport"),
  arrows: ui("edges"),
  edgeTools: ui("edge-tools"),
  nodes: ui("nodes"),
  tools: ui("graph-tools"),
  message: ui("graph-message"),
  onSelect: (state) => selectGraphState(state?.id ?? null),
});

function graphIsCurrent() {
  const source = modelEditor.input.value;
  return Boolean(displayedGraph && (displayedGraph === result?.model
    ? submitted?.modelText === source
    : snapshotSource === source));
}

function renderGraph() {
  const source = modelEditor.input.value;
  const candidate = result?.checks?.find(({ line }) => line === selectedLine);
  // A verdict describes the exact submitted pair. Never paint it over a changed draft.
  const check = !lastFailure && !isDirty() && typeof candidate?.holds === "boolean" && !candidate.error ? candidate : null;
  const currentCheckedModel = submitted?.modelText === source && result?.model;
  // The constructor has already drawn this exact model. Replacing it when
  // the verdict arrives would cancel a drag, edge selection or the undo action.
  // Keep the last drawing during raw input, but never let it edit newer text.
  const model = snapshotSource === source ? draftGraph : currentCheckedModel || (!visualMode ? draftGraph : null);
  const mode = check ? "result" : "draft";
  const message = draftGraphNote || (result?.modelError && !isDirty()
    ? "Исправьте модель, чтобы построить схему." : "Добавьте первое состояние, и оно появится на схеме.");
  root.dataset.graphMode = mode;
  const graphSize = ui("graph-size");
  const legend = ui("graph-legend");
  if (legend) {
    legend.hidden = !model;
    for (const item of legend.querySelectorAll('[data-legend="truth"]')) item.hidden = !check || Boolean(check.error);
  }
  // Changing formulas must not recenter the user's current diagram.
  if (model !== displayedGraph || (!model && message !== displayedMessage)) {
    displayedGraph = model;
    displayedMessage = message;
    displayedCheck = undefined;
    const previousState = graph.selected;
    graph.setModel(model, message);
    if (graph.nodeButtons.has(previousState)) graph.selectState(previousState, false);
    setText(graphSize, model ? [
      readQuantity(model.states.length, { one: "состояние", few: "состояния", many: "состояний" }),
      readQuantity(model.transitions.length, { one: "переход", few: "перехода", many: "переходов" }),
    ].join(" · ") : "");
  }
  if (displayedCheck !== check) {
    graph.showSatisfaction(check);
    displayedCheck = check;
    describeState();
  }
  updateGraphControls();
  ui("graph-formula").hidden = !check;
  if (ui("graph-formula-text").textContent !== (check?.formula ?? "")) paintFormula(ui("graph-formula-text"), check?.formula ?? "");
}

function stopDraftRequest() {
  clearTimeout(draftGraphTimer);
  draftGraphRequest?.controller.abort();
  draftGraphRequest = null;
}

function updateDraftGraph(fields, source) {
  stopDraftRequest();
  snapshotFields = fields;
  snapshotSource = source;
  rawModelIssue = null;
  const ids = new Set(fields?.states ?? []);
  const initial = new Set(fields?.initialStates ?? []);
  // The text parser may return incomplete drafts; the drawing code only accepts known ends.
  const transitions = (fields?.transitions ?? []).filter(([from, to]) => ids.has(from) && ids.has(to));
  draftGraphNote = transitions.length !== (fields?.transitions?.length ?? 0)
    ? hiddenEdgesNote : "";
  draftGraph = ids.size ? {
    states: [...ids].map((id) => ({
      id, initial: initial.has(id), labels: Array.isArray(fields.labels?.[id]) ? fields.labels[id] : [],
    })),
    transitions,
  } : null;
  renderGraph();
}

function rawTextIssue() {
  return !visualMode && rawModelIssue?.source === modelEditor.input.value ? rawModelIssue : null;
}

function scheduleTextPreview() {
  if (visualMode || isPreview) return;
  const source = modelEditor.input.value;
  if (draftGraphRequest?.source === source) return;
  stopDraftRequest();
  rawModelIssue = null;
  if (source === snapshotSource && snapshotFields && visualModelSource === source) {
    draftGraphNote = snapshotFields.transitions.length !== (draftGraph?.transitions.length ?? 0) ? hiddenEdgesNote : "";
    renderGraph();
    refreshEditorIssues();
    updateDirty();
    return;
  }
  const apply = fields => {
    visualModel.load(fields);
    visualModelSource = source;
    updateDraftGraph(fields, source);
    visualModel.selectState(graph.selected, false);
    refreshEditorIssues();
    updateDirty();
  };
  if (blankModelText(source)) { apply(emptyEditableModel()); return; }
  draftGraphNote = "Строим схему по текущему тексту…";
  renderGraph();
  // This parser also returns AP and incomplete structures. Its result,
  // not /api/check, is the source of truth for writing back to this draft.
  const request = { source, controller: new AbortController() };
  draftGraphRequest = request;
  const current = () => draftGraphRequest === request && !visualMode && source === modelEditor.input.value;
  draftGraphTimer = setTimeout(async () => {
    try {
      const fields = await readEditableModel(source, request.controller.signal);
      if (!current()) return;
      if (fields.modelError) {
        rawModelIssue = { source, issue: fields.modelError };
        draftGraphNote = "Исправьте текст модели, чтобы построить схему.";
      } else {
        apply(fields);
        return;
      }
    } catch (error) {
      if (!current()) return;
      rawModelIssue = { source, issue: { message: error instanceof TypeError
        ? "Нет связи с локальным сервером проверки." : error.message }, retry: true };
      draftGraphNote = "Не удалось обновить схему по тексту.";
    } finally {
      if (draftGraphRequest === request) draftGraphRequest = null;
    }
    renderGraph();
    refreshEditorIssues();
    updateDirty();
  }, 240);
}

function editorValues() {
  return { modelText: modelEditor.input.value, formulasText: formulasEditor.input.value };
}

function sameDraft(a, b) {
  return Boolean(a && b && a.modelText === b.modelText && a.formulasText === b.formulasText);
}

// An empty last row is not a new formula. Preserve leading/inner newlines:
// the checker returns 1-based line numbers for editor markers.
function sameCheckInput(a, b) {
  return Boolean(a && b && a.modelText === b.modelText && a.formulasText.trimEnd() === b.formulasText.trimEnd());
}

function isDirty() {
  return Boolean(submitted && !sameCheckInput(editorValues(), submitted));
}

function hasModel() {
  return Boolean(modelEditor.input.value.trim() && (!visualMode || visualModel.states.size));
}

function hasDraft(input) {
  return Boolean(input.modelText.trim() || input.formulasText.trim());
}

function setText(node, value) {
  if (node && node.textContent !== value) node.textContent = value;
}

function updateDirty() {
  const stale = isDirty();
  root.dataset.resultsStale = String(stale);
  let state = "ready";
  let message = "Проверка завершена";
  if (pending) {
    state = "pending";
    message = "Загружаем пример…";
  } else if (autoCheckTimer || checkRequest) {
    state = "pending";
    message = checkRequest?.manual ? "Идёт проверка…" : "Автопроверка…";
  } else if (lastFailure || modeIssue) {
    state = "error";
    message = modeIssue ? "Не удалось открыть конструктор"
      : lastFailure === "example" ? "Пример не загружен" : "Не удалось выполнить проверку";
  } else if (rawTextIssue()) {
    state = "error";
    message = rawTextIssue().retry ? "Не удалось обновить граф" : "Исправьте текст модели";
  } else if (draftNotice) {
    state = "dirty";
    message = draftNotice;
  } else if (stale) {
    state = "dirty";
    message = "Изменения не проверены";
  } else if (!result) {
    state = "idle";
    message = hasModel() ? "Введите формулу CTL"
      : formulasEditor.input.value.trim() ? "Задайте модель" : "Введите модель и формулы";
  } else if (result.modelError || errorCount) {
    state = "error";
    message = result.modelError ? "Исправьте модель" : "Ошибок в формулах: " + errorCount;
  } else if (!result.checks?.length) {
    state = "idle";
    message = "Добавьте хотя бы одну формулу";
  }
  status.hidden = false;
  status.dataset.state = state;
  setText(status, message);
  runButton.setAttribute("aria-busy", String(Boolean(checkRequest)));
  setText(runLabel, checkRequest?.manual ? "Проверяем…" : "Проверить");
  setText(checksSummary, stale ? (autoCheckTimer || checkRequest ? "Обновление…" : "") : summaryText);
  // Retain panel height during the short debounce without exposing old verdicts.
  ui("checks").style.visibility = stale ? "hidden" : "";
  output.style.visibility = stale && !draftNotice && !lastFailure ? "hidden" : "";
  for (const control of output.querySelectorAll("[data-current-draft]")) control.hidden = stale;
  for (const name of output.querySelectorAll("[data-old-state]")) name.hidden = !stale;
}

function setPending(kind) {
  if (kind) {
    draftNotice = "";
    const focused = document.activeElement;
    if ([runButton, exampleButton, clearButton].includes(focused)) focusAfterPending = focused;
    else if (focused?.classList.contains("ctl-feedback-action")) {
      focusAfterPending = kind === "example" ? exampleButton : runButton;
    }
  }
  pending = kind;
  for (const button of [runButton, exampleButton, clearButton]) button.disabled = Boolean(kind);
  exampleButton.setAttribute("aria-busy", String(kind === "example"));
  updateGraphControls();
  updateDirty();
  if (!kind && (focusAfterDialog || focusAfterPending)) {
    const target = focusAfterDialog || (document.activeElement === document.body && focusAfterPending);
    if (target?.isConnected) target.focus({ preventScroll: true });
    focusAfterDialog = null;
    focusAfterPending = null;
  }
}

async function confirmEditorAction({ title, message, accept = "Удалить", trigger = document.activeElement }) {
  // Reject, never silently accept, if another operation already owns the dialog.
  if (isPreview || !replaceDialog || replaceDialog.open) return false;
  const version = editVersion;
  setText(ui("replace-title"), title);
  setText(ui("replace-message"), message);
  setText(ui("replace-accept"), accept);
  replaceDialog.returnValue = "";
  return new Promise((resolve) => {
    replaceDialog.addEventListener("close", () => {
      const accepted = replaceDialog.returnValue === "accept" && version === editVersion;
      // The example button remains disabled until its async request finishes.
      if (trigger?.disabled) focusAfterDialog = trigger;
      else if (trigger?.isConnected) trigger.focus({ preventScroll: true });
      resolve(accepted);
    }, { once: true });
    replaceDialog.showModal();
    replaceCancel.focus({ preventScroll: true });
  });
}

async function allowReplacement(next, kind, trigger) {
  if (isPreview) return true;
  const draft = editorValues();
  const unfinished = visualMode && visualModel.hasPendingInput();
  if (!unfinished && (!hasDraft(draft) || sameDraft(draft, next))) return true;
  const clearing = kind === "clear";
  return confirmEditorAction({
    title: clearing ? "Очистить черновик?" : "Заменить черновик примером?",
    message: clearing ? "Модель и все формулы будут удалены из редактора."
      : "Вместо текущей модели и формул откроется пример железнодорожного переезда.",
    accept: clearing ? "Очистить" : "Заменить",
    trigger,
  });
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

function canEditGraph() {
  const source = modelEditor.input.value;
  if (isPreview || pending || visualRequest || visualModelSource !== source) return false;
  return visualMode ? !visualModelPanel.inert : snapshotSource === source && Boolean(snapshotFields);
}

function updateGraphControls() {
  const available = canEditGraph();
  graph.setEditable(available);
  for (const button of [addGraphButton, graphActionsButton]) button.hidden = isPreview;
  addGraphButton.disabled = !available;
  updateGraphActions(available);
  if (!available && menuSession) closeGraphMenu(false);
  if (!available && !isPreview && !visualMode && !pending) {
    const problem = rawTextIssue();
    const message = problem?.retry ? "Граф не обновился. "
      : problem ? "Граф только для просмотра. " : "Обновляем граф по тексту…";
    if (graphEditStatus.dataset.block === message) return;
    graphFeedback(message, true);
    graphEditStatus.dataset.block = message;
    if (problem) {
      graphEditStatus.dataset.state = "error";
      const action = element("button", "ctl-undo-edge", problem.retry ? "Повторить"
        : problem.issue.line ? "К строке " + problem.issue.line : "Исправить текст");
      action.type = "button";
      action.addEventListener("click", () => {
        if (problem.retry) scheduleTextPreview();
        else focusLine(modelEditor.input, problem.issue.line, problem.issue.column);
      });
      graphEditStatus.append(action);
    }
  } else if (!available || graphEditStatus.dataset.block) graphFeedback();
}

function graphFeedback(message = "", persist = false) {
  delete graphEditStatus.dataset.block;
  delete graphEditStatus.dataset.state;
  clearTimeout(graphFeedbackTimer);
  setText(graphEditStatus, message);
  if (message && !persist) graphFeedbackTimer = setTimeout(() => {
    const edge=graph.selectedEdge;
    setText(graphEditStatus,edge ? edge.from+" → "+edge.to : "");
  }, 4200);
}

function updateGraphActions(available = canEditGraph()) {
  const selected = graph.selected != null;
  graphActionsButton.disabled = !selected || !available;
  graphActionsButton.title = !available ? (pending ? "Подождите загрузки примера" : "Граф пока только для просмотра")
    : selected ? "Действия с выбранной вершиной" : "Сначала выберите вершину";
}

function describeState() {
  const panel = ui("state-details");
  const state = displayedGraph?.states.find(({id}) => id === graph.selected);
  updateGraphActions();
  panel.hidden = !state;
  if (!state) return;
  setText(ui("state-name"), state.id);
  ui("state-initial").hidden = !state.initial;
  const verdict = ui("state-verdict");
  verdict.hidden = !displayedCheck;
  if (displayedCheck) {
    const holds = displayedCheck.satisfying.includes(state.id);
    verdict.dataset.holds = String(holds);
    setText(verdict, holds ? "Формула истинна" : "Формула ложна");
  }
  const labels = state.labels.map(name => element("span", "", name));
  ui("state-labels").replaceChildren(...(labels.length ? labels : ["∅"]));
  const successors = [...graph.layout.links.get(state.id).to].map(id => {
    const link = element("button", "ctl-state-link", id);
    link.type = "button";
    link.setAttribute("aria-label", "Показать на графе: " + id);
    link.addEventListener("click", () => {
      selectGraphState(id);
      graph.nodeButtons.get(id)?.focus({ preventScroll: true });
    });
    return link;
  });
  ui("state-successors").replaceChildren(...(successors.length ? successors : ["∅"]));
  panel.querySelector("dl").scrollTop = 0;
}

// A node click already toggles selection in the graph. Mirror that exact
// value (including null) instead of selecting the clicked id a second time.
function selectGraphState(id) {
  if (id != null && !graph.nodeButtons.has(id)) return;
  if (graph.selected !== id) graph.selectState(id, false);
  if (!isPreview && visualModelSource === modelEditor.input.value && graphIsCurrent() && visualModel.selected !== id) {
    visualModel.selectState(id, false);
  }
  describeState();
}

function positionGraphMenu() {
  if (!menuSession || graphMenu.hidden) return;
  const vv = window.visualViewport;
  const left = vv?.offsetLeft ?? 0;
  const top = vv?.offsetTop ?? 0;
  const width = vv?.width ?? document.documentElement.clientWidth;
  const height = vv?.height ?? document.documentElement.clientHeight;
  const { x, y } = menuSession;
  graphMenu.style.maxHeight = Math.max(80, height - 16) + "px";
  const rect = graphMenu.getBoundingClientRect();
  graphMenu.style.left = Math.max(left + 8, Math.min(x, left + width - rect.width - 8)) + "px";
  graphMenu.style.top = Math.max(top + 8, Math.min(y, top + height - rect.height - 8)) + "px";
}

function closeGraphMenu(restore = false, focusId) {
  const old = menuSession;
  if (!old) return;
  menuSession = null;
  graphMenu.hidden = true;
  graphMenuBody.replaceChildren();
  addGraphButton.setAttribute("aria-expanded", "false");
  graphActionsButton.setAttribute("aria-expanded", "false");
  if (restore) {
    const fallback = old.trigger?.isConnected && !old.trigger.disabled ? old.trigger : graphActionsButton;
    const target = graph.nodeButtons.get(focusId ?? old.id) ?? fallback;
    if (!target.hidden) target.focus({ preventScroll: true });
  }
}

function popupStart({ id = null, x, y, trigger, point = null }, page = "menu") {
  if (!canEditGraph() || replaceDialog?.open || syntax.open) return;
  if (id !== null && !visualModel.getFields().states.includes(id)) return;
  closeGraphMenu(false);
  graph.cancelConnection();
  graph.clearEdge();
  if (id !== null) selectGraphState(id);
  trigger ??= graph.nodeButtons.get(id) ?? graphActionsButton;
  const bounds = trigger.getBoundingClientRect();
  menuSession = { id, x: Number.isFinite(x) ? x : bounds.left, y: Number.isFinite(y) ? y : bounds.bottom + 5,
    trigger, point, page: null, busy: false, revision: visualModel.revision };
  graphMenu.hidden = false;
  addGraphButton.setAttribute("aria-expanded", String(trigger === addGraphButton));
  graphActionsButton.setAttribute("aria-expanded", String(trigger === graphActionsButton));
  showMenuPage(page);
}

function menuAction(label, action, { danger = false, pressed } = {}) {
  const button = element("button", "ctl-graph-menu-item" + (danger ? " ctl-graph-menu-danger" : ""), label);
  button.type = "button";
  if (typeof pressed === "boolean") button.setAttribute("aria-pressed", String(pressed));
  button.addEventListener("click", () => { if (!menuSession?.busy) action(button); });
  graphMenuBody.append(button);
  return button;
}

function renderMenuFrame(title, page) {
  const session = menuSession;
  session.page = page;
  graphMenu.dataset.page=page;
  graphMenuTitle.title=title;
  graphMenuBody.replaceChildren();
  graphMenu.scrollTop = 0;
  setText(graphMenuTitle, title);
}

function focusMenuFirst(field) {
  positionGraphMenu();
  (field ?? graphMenuBody.querySelector("button, input"))?.focus({ preventScroll: true });
}

function menuError(message, field) {
  if (!menuSession) return;
  let error = graphMenuBody.querySelector("[data-graph-error]");
  if (!error) {
    error = element("p", "ctl-graph-menu-note is-error");
    error.dataset.graphError = "";
    error.id = "ctl-graph-input-error";
    error.setAttribute("role", "alert");
    graphMenuBody.append(error);
  }
  setText(error, message);
  if (field) {
    field.setAttribute("aria-invalid", "true");
    field.setAttribute("aria-describedby", error.id);
    field.focus({ preventScroll: true });
  }
  positionGraphMenu();
}

async function applyCanvasEdit(payload, { session = null, field = null, onSuccess } = {}) {
  if (!canEditGraph() || replaceDialog?.open || syntax.open || (session && (menuSession !== session || session.busy))) return;
  // Deletion awaits a dialog; a late acceptance must never affect a draft
  // that changed even if the state name survived.
  const source = modelEditor.input.value, version = editVersion, mode = visualMode;
  const canApply = () => canEditGraph() && source === modelEditor.input.value && version === editVersion &&
    mode === visualMode && (!session || menuSession === session);
  if (session) session.busy = true;
  let response;
  try {
    response = await visualModel.applyGraphEdit(payload, canApply);
  } catch (error) {
    if (!visualMode && source === modelEditor.input.value && snapshotSource === source && snapshotFields) {
      visualModel.load(snapshotFields);
      visualModel.selectState(graph.selected, false);
      if (session) session.revision = visualModel.revision;
    }
    response = { ok: false, message: visualMode ? "Не удалось изменить модель."
      : (error?.message || "Не удалось изменить модель.") + " Исходный текст сохранён." };
  } finally {
    if (session) session.busy = false;
  }
  // An operation waiting on a confirmation can outlive its menu.
  if (session && menuSession !== session) return;
  if (!response?.ok) {
    if (!response?.cancelled) {
      const message = response?.message || "Не удалось изменить модель.";
      if (session) menuError(message, field);
      else graphFeedback(message);
    }
    return;
  }
  if (session) session.revision = visualModel.revision;
  graphFeedback(response.message || (response.changed ? "Модель изменена." : "Без изменений."));
  onSuccess?.(response);
}

function addMenuNameForm(session, { label, buttonLabel, placeholder, type }) {
  const rename = type === "rename";
  const form = element("form", "ctl-graph-menu-form" + (rename ? " ctl-inline-rename" : ""));
  form.noValidate = true;
  const caption = element("label", "", label);
  const input = element("input");
  input.type = "text";
  input.name = "name";
  input.id = rename ? "ctl-state-rename-input" : "ctl-graph-action-name";
  input.placeholder = placeholder;
  if (type === "state" || rename) input.value = placeholder;
  if (rename) input.setAttribute("aria-label", "Новое имя состояния «" + session.id + "»");
  input.autocomplete = "off";
  input.autocapitalize = "off";
  input.spellcheck = false;
  caption.htmlFor = input.id;
  const submit = element("button", "ctl-button", buttonLabel);
  submit.type = "submit";
  input.addEventListener("input", () => {
    input.removeAttribute("aria-invalid");
    input.removeAttribute("aria-describedby");
    graphMenuBody.querySelector("[data-graph-error]")?.remove();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const name = input.value.trim();
    const payload = type === "state"
      ? { type: "add-state", name, ...(session.id === null ? {} : { from: session.id }) }
      : { type: rename ? "rename-state" : "add-label", id: session.id, name };
    payload.expectedRevision = session.revision;
    applyCanvasEdit(payload, { session, field: input, onSuccess: (res) => {
      if (type === "state") {
        if (session.point) graph.placeState(res.id, session.point.x, session.point.y);
        selectGraphState(res.id);
        closeGraphMenu(true, res.id);
      } else if (rename) {
        selectGraphState(res.id);
        closeGraphMenu(true, res.id);
      } else {
        showMenuPage("labels", name);
      }
    } });
  });
  form.append(caption, input, submit);
  graphMenuBody.append(form);
  return input;
}

function showMenuPage(page, focusLabel) {
  const session = menuSession;
  if (!session) return;
  const { id } = session;
  const fields = visualModel.getFields();
  if (id !== null && !fields.states.includes(id)) { closeGraphMenu(true); return; }
  const done = (res) => closeGraphMenu(true, res.id);
  const back = () => menuAction("Назад", () => showMenuPage("menu"));
  if (page === "new") {
    renderMenuFrame(id === null ? "Новое состояние" : "Новое состояние с переходом", page);
    if (id !== null) graphMenuBody.append(element("p", "ctl-graph-menu-note", "Из «" + id + "» в новое состояние."));
    const input = addMenuNameForm(session, { label: "Имя состояния", buttonLabel: id===null ? "Добавить" : "Создать и связать", placeholder: visualModel.suggestStateName?.() ?? "s0", type: "state" });
    menuAction("Отмена", () => closeGraphMenu(true));
    focusMenuFirst(input);
    input.select();
  } else if (page === "rename") {
    renderMenuFrame("Переименовать " + id, page);
    const input = addMenuNameForm(session, { label: "Новое имя состояния", buttonLabel: "Сохранить",
      placeholder: id, type: "rename" });
    menuAction("Отмена", () => closeGraphMenu(true));
    focusMenuFirst(input);
    input.select();
  } else if (page === "labels") {
    renderMenuFrame("Предикаты: " + id, page);
    const selected = new Set(Object.hasOwn(fields.labels, id) ? fields.labels[id] : []);
    let focusItem = null;
    for (const name of new Set([...fields.propositions, ...selected])) {
      const checked = selected.has(name);
      const item = menuAction(name, () => applyCanvasEdit(
        { type: "set-label", id, name, value: !checked, expectedRevision: session.revision },
        { session, onSuccess: () => showMenuPage("labels", name) }), { pressed: checked });
      if (name === focusLabel) focusItem = item;
    }
    addMenuNameForm(session, { label: "Новый предикат для состояния", buttonLabel: "Добавить", placeholder: "p", type: "label" });
    back(); focusMenuFirst(focusItem);
  } else {
    if (id===null) { showMenuPage("new"); return; }
    renderMenuFrame(id,"menu");
    const initial=fields.initialStates.includes(id);
    menuAction("Добавить переход", () => {
      closeGraphMenu(true,id);
      graph.beginConnection(id);
    });
    menuAction("Переименовать", () => showMenuPage("rename")).title="Переименовать (F2)";
    menuAction("Предикаты", () => showMenuPage("labels"));
    menuAction("Начальное", () => applyCanvasEdit(
      { type:"set-initial",id,value:!initial,expectedRevision:session.revision },
      { session,onSuccess:done }),{ pressed:initial });
    menuAction("Удалить", trigger=>applyCanvasEdit(
      { type:"delete-state",id,trigger,expectedRevision:session.revision },
      { session,onSuccess:done }),{ danger:true }).setAttribute("aria-label","Удалить состояние");
    focusMenuFirst();
  }
}

// Replace only the changed span when undoing back to the exact raw source.
function replacementSpan(source, next) {
  let start=0, end=source.length, tail=next.length;
  while (start<end && start<tail && source[start]===next[start]) start++;
  while (end>start && tail>start && source[end-1]===next[tail-1]) { end--; tail--; }
  return { start, end, text: next.slice(start,tail) };
}

function removeGraphEdge({from,to}) {
  const before = visualMode ? null : modelEditor.input.value;
  applyCanvasEdit({type:"set-edge",from,to,value:false,expectedRevision:visualModel.revision}, {
    onSuccess:()=>{
      graph.nodeButtons.get(from)?.focus({preventScroll:true});
      const revision=visualModel.revision;
      const undo=element("button","ctl-undo-edge","Вернуть");
      undo.type="button";
      const rawUndo = before === null ? null : { before, after: modelEditor.input.value };
      undo.addEventListener("click",()=>applyCanvasEdit(
        {type:"set-edge",from,to,value:true,expectedRevision:revision,rawUndo},
        {onSuccess:()=>graph.selectEdge(from,to)}));
      graphFeedback("Переход удалён. ");
      graphEditStatus.append(undo);
    }
  });
}

function focusField(input, options) {
  input.closest("details")?.setAttribute("open", "");
  input.focus(options);
}

function focusLine(input, line = 1, column) {
  if (!input) return;
  const lines = input.value.split("\n");
  const index = Math.min(lines.length - 1, Math.max(0, (line || 1) - 1));
  const chars = [...lines[index]];
  const col = Math.min(chars.length, Math.max(0, (column || 1) - 1));
  const before = lines.slice(0, index).reduce((n, text) => n + text.length + 1, 0);
  const start = before + chars.slice(0, col).join("").length;
  const end = column ? start + (chars[col]?.length || 0) : before + lines[index].length;
  focusField(input, { preventScroll: true });
  input.setSelectionRange(start, end);
  if (input.tagName === "TEXTAREA") {
    const lineHeight = parseFloat(getComputedStyle(input).lineHeight);
    const top = index * lineHeight;
    if (lineHeight && (top < input.scrollTop || top + lineHeight > input.scrollTop + input.clientHeight)) {
      input.scrollTop = Math.max(0, top - input.clientHeight / 3);
    }
  }
  input.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function goToModel(issue) {
  if (visualMode && !issue?.line) {
    if (!issue) { visualModel.focusStart(); return; }
    if (visualModel.focusIssue(issue)) return;
  }
  setVisualMode(false);
  refreshEditorIssues();
  focusLine(modelEditor.input, issue?.line, issue?.column);
}

function goToFormula(line, column) {
  if (visualMode) focusLine(visualFormulas.rows[line - 1]?.input, 1, column);
  else focusLine(formulasEditor.input, line, column);
}

function focusFormulaEditor() {
  const field = visualMode
    ? (visualFormulas.rows.find(({ input }) => !input.value.trim()) ?? visualFormulas.rows[0])?.input
    : formulasEditor.input;
  field?.focus();
}

function inspectResultState(id) {
  if (isDirty()) return;
  // IDs may contain arbitrary supported Unicode; compare the dataset, not a CSS selector.
  const button = [...ui("nodes").querySelectorAll("[data-state]")].find((node) => node.dataset.state === id);
  if (!button) return;
  selectGraphState(id);
  button.focus({ preventScroll: true });
  button.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function reportAction(label, action, needsCurrent = false) {
  if (isPreview) return;
  const button = element("button", "ctl-button ctl-feedback-action", label);
  button.type = "button";
  if (needsCurrent) {
    button.dataset.currentDraft = "";
    button.hidden = isDirty();
  }
  button.addEventListener("click", action);
  output.append(button);
}

function setEditorIssues(error, check) {
  const dirty = isDirty();
  const modelIssue = modeIssue ?? rawTextIssue()?.issue ?? (dirty ? null : error);
  const formulaIssue = dirty ? null : check?.error;

  const modelError = ui("model-error");
  modelError.hidden = !modelIssue;
  setText(modelError, modelIssue ? issueText(modelIssue) : "");
  const formulaError = ui("formula-error");
  formulaError.hidden = !formulaIssue;
  setText(formulaError, formulaIssue ? issueText(formulaIssue, check.line) : "");

  modelEditor.input.setAttribute("aria-invalid", String(Boolean(modelIssue)));
  formulasEditor.input.setAttribute("aria-invalid", String(!dirty && Boolean(result?.checks?.some((entry) => entry.error))));
  modelEditor.errors = new Set(modelIssue?.line ? [modelIssue.line] : []);
  formulasEditor.errors = new Set(dirty ? [] : (result?.checks ?? []).filter((entry) => entry.error).map((entry) => entry.line));
  formulasEditor.active = dirty ? 0 : (check?.line ?? 0);
  if (visualMode) visualFormulas.mark(formulasEditor.active, formulasEditor.errors);
  else {
    modelEditor.render();
    formulasEditor.render();
  }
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
  renderGraph();
  for (const [line, row] of checkRows) row.setAttribute("aria-pressed", String(line === selectedLine));

  if (result?.modelError) {
    const error = result.modelError;
    showConsoleMessage("Структура Крипке · " + issueText(error), error.context, true);
    reportAction(error.line ? "К строке " + error.line + " в тексте модели" : "К редактору модели", () => goToModel(error), true);
    return;
  }
  if (!check) {
    showConsoleMessage(hasModel() ? "Введите формулу CTL. Результаты обновляются автоматически."
      : "Задайте модель и формулы CTL. Проверка запустится автоматически.");
    if (hasModel()) reportAction("К формулам", focusFormulaEditor, Boolean(result));
    else reportAction("Создать состояние", () => goToModel());
    return;
  }
  if (check.error) {
    showConsoleMessage(issueText(check.error, check.line), check.error.context, true, check.formula);
    reportAction("К строке " + check.line, () => goToFormula(check.line, check.error.column), true);
    return;
  }

  const heading = element("p", "ctl-console-heading");
  const formula = element("code");
  paintFormula(formula, check.formula);
  formula.prepend(check.holds ? "M ⊨ " : "M ⊭ ");
  heading.append(element("span", "ctl-console-prompt", "❯"), formula);
  heading.firstChild.setAttribute("aria-hidden", "true");
  const satisfying = new Set(check.satisfying);
  const failing = result.model.states.map(({ id }) => id).filter((id) => !satisfying.has(id));
  const rows = element("dl");
  const detailRows = [
    ["Истинна в состояниях", check.satisfying, "is-true"],
    ["Ложна в состояниях", failing, "is-false"],
  ];
  if (!check.holds) detailRows.unshift(["Ложна в начальных состояниях", check.failingInitial, "is-false"]);
  for (const [label, values, tone] of detailRows) {
    const value = element("dd");
    if (values.length) {
      const states = element("ul", "ctl-result-states");
      for (const state of values) {
        const item = element("li");
        const inspect = element("button", "ctl-result-state " + tone, state);
        inspect.type = "button";
        inspect.dataset.currentDraft = "";
        inspect.hidden = isDirty();
        inspect.setAttribute("aria-label", "Показать на графе: " + state);
        inspect.addEventListener("click", () => inspectResultState(state));
        // In a previous result this is a name, not a disabled control for today's graph.
        const oldName = element("span", "ctl-result-state " + tone, state);
        oldName.dataset.oldState = "";
        oldName.hidden = !isDirty();
        item.append(inspect, oldName);
        states.append(item);
      }
      value.append(states);
    } else value.append("∅");
    rows.append(element("dt", null, label), value);
  }
  const explanation = element("p", "ctl-console-message", check.holds
    ? "Формула выполняется во всех начальных состояниях."
    : "Формула не выполняется хотя бы в одном начальном состоянии.");
  output.replaceChildren(heading, explanation, rows);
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
    const label = check.error ? "Ошибка" : check.holds ? "Выполняется" : "Не выполняется";
    const verdict = element("span", "ctl-verdict", label);
    row.setAttribute("aria-label", "Формула " + check.line + ": " + check.formula + ". " + label);
    verdict.classList.toggle("is-false", check.holds === false);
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
  // Rechecking different formulas with unchanged model text must preserve zoom, pan and node focus.
  const sameModel = input && submitted?.modelText === input.modelText;
  if (sameModel && response?.model && result?.model) response = { ...response, model: result.model };
  submitted = input;
  result = response;
  const checks = result?.checks ?? [];
  errorCount = checks.filter((entry) => entry.error).length;
  summaryText = checks.length ? "Выполняются: " + checks.filter((entry) => entry.holds === true).length
    + " из " + checks.length + (errorCount ? " · Ошибок: " + errorCount : "") : "";
  lastFailure = null;
  selectedLine = checks.find(({ line }) => line === preferredLine)?.line ?? checks[0]?.line ?? 0;
  renderCheckList(checks);

  updateDirty();
  showSelected();
}

async function getJson(url, options) {
  const response = await fetch(url, options);
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) throw new Error(payload?.error ?? "Сервер не смог обработать запрос (HTTP " + response.status + ").");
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
  return blankModelText(modelText)
    ? Promise.resolve(emptyEditableModel())
    : postJson("./api/model", { modelText }, signal);
}

function setVisualMode(enabled) {
  const openingBuilder = enabled && visualModelPanel.inert;
  if (enabled !== visualMode) {
    closeGraphMenu(false);
    graph.cancelConnection();
    visualModel.closePickers();
  }
  visualMode = enabled;
  for (const editor of editors) editor.frame.inert = enabled;
  visualModelPanel.inert = !enabled;
  visualFormulasPanel.inert = !enabled;
  if (enabled) stopDraftRequest();
  if (openingBuilder) visualModel.render();
  root.dataset.editMode = enabled ? "visual" : "text";
  renderGraph();
  // Text mode also allows changing the inspected state. Reconcile the
  // constructor's chip when its data matches the graph again.
  if (enabled && graphIsCurrent() && visualModel.selected !== graph.selected) {
    visualModel.selectState(graph.selected, false);
  }
  rawModeButton.setAttribute("aria-pressed", String(!enabled));
  visualModeButton.setAttribute("aria-pressed", String(enabled));
  if (!enabled && !isPreview && snapshotSource !== modelEditor.input.value) scheduleTextPreview();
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

// A shorter report (e.g. true after false) must not pull the input away
// from the caret when the editor is near the bottom of the document.
function keepTypingPosition() {
  if (window.scrollY > 0 && document.activeElement?.closest(".ctl-formulas")) {
    root.style.minHeight = Math.ceil(window.scrollY + window.innerHeight) + "px";
  }
}

window.addEventListener("scroll", () => {
  if (!root.style.minHeight) return;
  const bottom = Math.ceil(window.scrollY + window.innerHeight);
  if (bottom < parseFloat(root.style.minHeight)) root.style.minHeight = window.scrollY > 0 ? bottom + "px" : "";
}, { passive: true });
window.addEventListener("resize", () => { root.style.minHeight = ""; });

function onEditorInput() {
  keepTypingPosition();
  cancelVisualRequest();
  modeIssue = null;
  editVersion += 1;
  const hadPrompt = Boolean(draftNotice);
  draftNotice = "";
  if (lastFailure || hadPrompt) {
    lastFailure = null;
    showSelected();
  }
  scheduleAutoCheck();
  updateDirty();
  renderGraph();
  if (!paintFrame) paintFrame = requestAnimationFrame(() => { paintFrame = 0; refreshEditorIssues(); });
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
      const fields = source === snapshotSource && snapshotFields ? snapshotFields : await readEditableModel(source, request.signal);
      if (visualRequest !== request || source !== modelEditor.input.value) return;
      if (fields.modelError) {
        modeIssue = fields.modelError;
        return;
      }
      visualModel.load(fields);
      visualModelSource = source;
      updateDraftGraph(fields, source);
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
      updateGraphControls();
      updateDirty();
      refreshEditorIssues();
      if (modeIssue) {
        if (modeIssue.line) focusLine(modelEditor.input, modeIssue.line, modeIssue.column);
        else modelEditor.input.focus();
      }
    }
  }
}

function showRequestError(error, kind) {
  const message = error instanceof TypeError
    ? "Нет связи с локальным сервером проверки."
    : error.message;
  lastFailure = kind;
  if (kind === "check" && !visualMode && snapshotSource !== modelEditor.input.value) {
    draftGraphNote = "Не удалось построить граф. Повторите проверку.";
  }
  const kept = kind === "check" ? " Текст модели и формул сохранён в редакторе." : " Текущий ввод не изменён.";
  showConsoleMessage(message + kept, null, true);
  reportAction(kind === "example" ? "Повторить загрузку примера" : "Повторить проверку",
    kind === "example" ? () => loadExample() : runCheck);
  renderGraph();
}

function replaceEditorDraft({ modelText, formulasText }, fields) {
  root.style.minHeight = "";
  cancelCheck();
  editVersion += 1;
  closeGraphMenu(false);
  graph.cancelConnection();
  graph.resetLayout();
  graphFeedback();
  graph.selectState(null, false);
  draftNotice = "";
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
    updateDraftGraph(fields, modelEditor.input.value);
    visualFormulas.load(formulasEditor.input.value);
    visualFormulasSource = formulasEditor.input.value;
    visualModelPanel.scrollTop = 0;
    visualFormulasPanel.scrollTop = 0;
  }
}

async function clearDraft() {
  if (pending || isPreview || replaceDialog?.open) return;
  const empty = { modelText: "", formulasText: "" };
  const version = editVersion;
  if (!(await allowReplacement(empty, "clear", clearButton)) || pending || version !== editVersion) return;
  replaceEditorDraft(empty, emptyEditableModel());
  setResult(null, null);
  if (visualMode) visualModel.focusStart();
  else modelEditor.input.focus();
}

async function loadExample() {
  if (pending || replaceDialog?.open) return;
  const version = editVersion;
  setPending("example");
  try {
    const preset = isPreview ? JSON.parse(exampleSeed.textContent) : await getJson("./api/example");
    const fields = isPreview ? null : await readEditableModel(preset.modelText);
    if (fields?.modelError) throw new Error(fields.modelError.message);
    // A slow response must never replace edits made after the request started.
    if (editVersion !== version) {
      draftNotice = "Ввод сохранён, пример не применён";
      return;
    }
    if (!(await allowReplacement(preset, "example", exampleButton))) return;
    // The local dialog is asynchronous: only replace exactly the draft it described.
    if (version !== editVersion) {
      draftNotice = "Ввод сохранён, пример не применён";
      return;
    }
    replaceEditorDraft(preset, fields);
    setVisualMode(visualMode);
    const savedLine = isPreview ? window.openai?.widgetState?.privateContent?.line : null;
    setResult(preset.result, editorValues(), savedLine ?? preset.selectedLine);
  } catch (error) {
    if (!result && visualModelSource === null) setVisualMode(false);
    showRequestError(error, "example");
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

function promptForInput(message, label, focus) {
  draftNotice = message;
  updateDirty();
  if (!result) {
    showConsoleMessage(message);
    reportAction(label, focus);
    return;
  }
  // Keep the previous report intact even when the new request lacks an input.
  output.querySelector(".ctl-input-prompt")?.remove();
  const prompt = element("p", "ctl-input-prompt");
  const button = element("button", "ctl-button ctl-feedback-action", label);
  button.type = "button";
  button.addEventListener("click", focus);
  prompt.append(message, " ", button);
  output.prepend(prompt);
}

function cancelCheck() {
  clearTimeout(autoCheckTimer);
  autoCheckTimer = 0;
  checkRequest?.controller.abort();
  checkRequest = null;
}

function scheduleAutoCheck() {
  if (isPreview) return;
  const input = editorValues();
  if (sameCheckInput(checkRequest?.input, input)) return;
  // Invalidate immediately on input, not after debounce. Even an already
  // resolved request for A may no longer paint over an A → B → A sequence.
  cancelCheck();
  if (!hasModel() || !input.formulasText.trim()) {
    setResult(null, null);
    return;
  }
  if (sameCheckInput(submitted, input)) return;
  autoCheckTimer = setTimeout(() => {
    autoCheckTimer = 0;
    performCheck(input, false);
  }, 350);
}

function activeFormulaLine() {
  const active = document.activeElement;
  if (active === formulasEditor.input) return active.value.slice(0, active.selectionStart).split("\n").length;
  return visualFormulas.rows.findIndex(({ input }) => input === active) + 1;
}

async function performCheck(input, manual) {
  if (sameCheckInput(checkRequest?.input, input)) return;
  cancelCheck();
  const request = { input, controller: new AbortController(), manual };
  checkRequest = request;
  draftNotice = "";
  updateDirty();
  try {
    const response = await postJson("./api/check", input, request.controller.signal);
    if (checkRequest !== request || !sameCheckInput(input, editorValues())) return;
    const checks = response.checks ?? [];
    const issue = checks.find(check => check.error) ?? checks.find(check => check.holds === false);
    const activeLine = activeFormulaLine();
    const line = manual ? issue?.line ?? selectedLine
      : checks.some(check => check.line === activeLine) ? activeLine : selectedLine;
    keepTypingPosition();
    setResult(response, input, line);
  } catch (error) {
    if (checkRequest === request && sameCheckInput(input, editorValues())) showRequestError(error, "check");
  } finally {
    if (checkRequest === request) checkRequest = null;
    updateDirty();
  }
}

function runCheck() {
  if (pending || isPreview || replaceDialog?.open) return;
  const input = editorValues();
  if (visualMode && visualModel.hasPendingInput()) {
    promptForInput("Добавьте введённое имя или очистите поле.", "К незавершённому полю", () => visualModel.focusPendingInput());
    return;
  }
  if (!hasModel()) {
    promptForInput("Сначала задайте модель.", "К редактору модели", () => goToModel());
    return;
  }
  if (!input.formulasText.trim()) {
    promptForInput("Введите хотя бы одну формулу для проверки.", "К формулам", focusFormulaEditor);
    return;
  }
  return performCheck(input, true);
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
checkList.addEventListener("keydown", (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  const row = event.target.closest("[data-formula-line]");
  if (!row) return;
  const rows = [...checkRows.values()];
  const i = rows.indexOf(row);
  const next = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: rows.length - 1 }[event.key];
  if (typeof next !== "number") return;
  event.preventDefault();
  const target = rows[Math.max(0, Math.min(next, rows.length - 1))];
  target.focus();
  target.click();
});

runButton.addEventListener("click", runCheck);
addGraphButton.addEventListener("click", () => {
  if (menuSession?.trigger === addGraphButton) closeGraphMenu(true);
  else popupStart({ trigger: addGraphButton }, "new");
});
graphActionsButton.addEventListener("click", () => {
  if (menuSession?.trigger === graphActionsButton) { closeGraphMenu(true); return; }
  if (graph.selected != null) popupStart({ id: graph.selected, trigger: graphActionsButton });
});
visualModelPanel.addEventListener("ctl:state-renamed", ({ detail: { from, to } }) => {
  graph.renamePosition(from, to);
});
visualModelPanel.addEventListener("ctl:state-selected", (event) => {
  if (!visualMode || !graphIsCurrent()) return;
  if (graph.selected !== event.detail.id) selectGraphState(event.detail.id);
});
ui("state-close").addEventListener("click", () => {
  graph.cancelConnection();
  graph.selectState(null);
  graphViewport.focus({ preventScroll: true });
});

const graphViewport = ui("viewport");
graphViewport.addEventListener("ctl:graph-menu", ({ detail }) => {
  const { id = null, x, y, trigger } = detail;
  popupStart({ id, x, y, trigger, point: id === null && Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null });
});
graphViewport.addEventListener("ctl:graph-create", ({detail:{id=null,x,y,trigger}}) => {
  popupStart({id,x,y,trigger,point:{x,y}},"new");
});
graphViewport.addEventListener("ctl:graph-rename", ({detail})=>popupStart(detail,"rename"));
graphViewport.addEventListener("ctl:graph-edge-select", ({detail})=>{
  if (!detail) { graphFeedback(); return; }
  graphFeedback();
  const address=element("span","ctl-edge-summary");
  address.title=detail.from+" → "+detail.to;
  address.append(element("span","",detail.from)," → ",element("span","",detail.to));
  graphEditStatus.replaceChildren(address);
});
graphViewport.addEventListener("ctl:graph-feedback", ({detail})=>graphFeedback(detail));
graphViewport.addEventListener("ctl:graph-remove", ({detail})=>removeGraphEdge(detail));
function connectionHint({id, exists} = {}) {
  if (id != null) {
    const label = id === retarget?.oldTo ? "Цель не изменится" : exists ? "Переход уже есть" : "Цель";
    graphFeedback(label + ": " + id, true);
    return;
  }
  graphFeedback(retarget ? "Выберите новую цель. Esc отменяет перенос."
    : "Укажите вершину или потяните в пустое место для новой.",true);
}
graphViewport.addEventListener("ctl:graph-connecting", ({ detail: { from,oldTo } }) => {
  retarget=oldTo===null ? null : {from,oldTo};
  connectionRevision=visualModel.revision;
  connectionHint();
});
graphViewport.addEventListener("ctl:graph-target", ({ detail }) => connectionHint(detail));
graphViewport.addEventListener("ctl:graph-cancel", () => {
  retarget = null; connectionRevision = null;
  graphFeedback();
});
graphViewport.addEventListener("ctl:graph-connect", ({ detail: { from, to } }) => {
  const operation = retarget?.from === from ? { type: "retarget-edge", from, oldTo: retarget.oldTo, to }
    : { type: "set-edge", from, to, value: true };
  if (Number.isInteger(connectionRevision)) operation.expectedRevision = connectionRevision;
  retarget = null; connectionRevision = null;
  graphFeedback();
  applyCanvasEdit(operation, { onSuccess: () => graph.selectEdge(from,to) });
});

graphMenu.addEventListener("keydown", (event) => {
  if (!menuSession || event.isComposing || event.defaultPrevented) return;
  if (event.key === "Escape") {
    event.preventDefault(); event.stopPropagation(); closeGraphMenu(true); return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || !event.target.matches("button.ctl-graph-menu-item")) return;
  const buttons = [...graphMenuBody.querySelectorAll("button.ctl-graph-menu-item:not([disabled])")];
  const i = buttons.indexOf(event.target);
  const target = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: buttons.length - 1 }[event.key];
  if (typeof target === "number") {
    event.preventDefault(); buttons[(target + buttons.length) % buttons.length]?.focus();
  }
});
graphMenu.addEventListener("input", () => { editVersion += 1; });
document.addEventListener("pointerdown", (event) => {
  if (!menuSession || replaceDialog?.open || graphMenu.contains(event.target) ||
      addGraphButton.contains(event.target) || graphActionsButton.contains(event.target)) return;
  closeGraphMenu(false);
}, true);
document.addEventListener("focusin", (event) => {
  if (!menuSession || replaceDialog?.open || graphMenu.contains(event.target) ||
      event.target === addGraphButton || event.target === graphActionsButton) return;
  closeGraphMenu(false);
});
window.addEventListener("resize", positionGraphMenu);
window.visualViewport?.addEventListener("resize", positionGraphMenu);
window.visualViewport?.addEventListener("scroll", positionGraphMenu);
exampleButton.addEventListener("click", loadExample);
clearButton.addEventListener("click", clearDraft);
ui("help").addEventListener("click", () => syntax.showModal());
rawModeButton.addEventListener("click", () => {
  if (visualMode && visualModel.hasPendingInput()) {
    visualModel.focusPendingInput();
    draftNotice = "Сначала добавьте имя или очистите поле";
    updateDirty();
    return;
  }
  cancelVisualRequest();
  modeIssue = null;
  setVisualMode(false);
  updateDirty();
  refreshEditorIssues();
});
visualModeButton.addEventListener("click", enterVisualMode);
for (const code of syntax.querySelectorAll("[data-formula]")) paintFormula(code, code.textContent);

for (const editor of editors) {
  editor.input.addEventListener("input", () => {
    onEditorInput();
    if (editor === modelEditor) scheduleTextPreview();
  });
}

visualModelPanel.addEventListener("input", () => { editVersion += 1; });

root.addEventListener("keydown", (event) => {
  if (replaceDialog?.open || syntax.open || event.isComposing || event.defaultPrevented) return;
  if (menuSession && graphMenu.contains(event.target)) return;
  if (event.key === "Escape" && !event.target.matches("input,textarea,select") && graph.selected != null) {
    event.preventDefault();
    graph.selectState(null);
    if (event.target.closest("#ctl-graph-panel")) graphViewport.focus({ preventScroll: true });
    return;
  }
  if (event.key === "F2" && !event.altKey && !event.ctrlKey && !event.metaKey && canEditGraph()) {
    const trigger = event.target.closest("[data-state]");
    if (trigger) { event.preventDefault(); popupStart({ id: trigger.dataset.state, trigger }, "rename"); }
    return;
  }
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && !event.isComposing &&
      !event.repeat && event.key === "Enter" && !syntax.open && !isPreview) {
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
if (isPreview) {
  loadExample();
} else {
  replaceEditorDraft({ modelText: "", formulasText: "" }, emptyEditableModel());
  for (const editor of editors) editor.input.disabled = false;
  setVisualMode(true);
  setResult(null, null);
  rawModeButton.disabled = false;
  visualModeButton.disabled = false;
  setPending(false);
}

