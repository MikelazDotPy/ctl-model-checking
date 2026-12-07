const COLUMN_GAP = 148;
const ROW_GAP = 108;

function positionStates(model) {
  const links = new Map(
    model.states.map(({ id }) => [id, { from: new Set(), to: new Set() }])
  );
  for (const [source, target] of model.transitions) {
    links.get(source).to.add(target);
    if (source !== target) links.get(target).from.add(source);
  }

  const ranks = new Map();
  const advance = (seeds) => {
    const queue = [];
    for (const id of seeds) {
      if (ranks.has(id)) continue;
      ranks.set(id, 0);
      queue.push(id);
    }
    for (let index = 0; index < queue.length; index += 1) {
      const current = queue[index];
      for (const next of links.get(current).to) {
        if (ranks.has(next)) continue;
        ranks.set(next, ranks.get(current) + 1);
        queue.push(next);
      }
    }
  };

  advance(model.states.filter(({ id }) => !links.get(id).from.size).map(({ id }) => id));
  // Cycles can have no source. Seed any still-unvisited component.
  for (const state of model.states.filter(({ initial }) => initial)) advance([state.id]);
  for (const state of model.states) advance([state.id]);

  const columns = [];
  for (const { id } of model.states) {
    const rank = ranks.get(id);
    (columns[rank] ??= []).push(id);
  }

  const forwardLinks = new Map(
    [...ranks].map(([id, rank]) => [id, [...links.get(id).to].filter((next) => ranks.get(next) > rank).length])
  );
  for (const column of columns) {
    column.sort((a, b) => forwardLinks.get(b) - forwardLinks.get(a));
  }

  const widest = columns.reduce((max, column) => Math.max(max, column.length), 0);
  const height = (widest - 1) * ROW_GAP;
  const points = new Map();
  columns.forEach((column, rank) => {
    for (const [index, id] of column.entries()) {
      const priorParents = [...links.get(id).from].filter((parent) => ranks.get(parent) === rank - 1);
      const y = column.length === 1 && priorParents.length
        ? priorParents.reduce((sum, parent) => sum + points.get(parent).y, 0) / priorParents.length
        : (height - (column.length - 1) * ROW_GAP) / 2 + index * ROW_GAP;
      points.set(id, { x: rank * COLUMN_GAP, y });
    }
  });
  return { points, links, width: (columns.length - 1) * COLUMN_GAP, height };
}

function radialPoint(center, reference, distance) {
  const dx = reference.x - center.x;
  const dy = reference.y - center.y;
  const scale = distance / (Math.hypot(dx, dy) || 1);
  return { x: center.x + dx * scale, y: center.y + dy * scale };
}

function drawConnection(context, source, target, bend) {
  const { x, y, radius } = source;
  const dx = target.x - x;
  const dy = target.y - y;
  const length = Math.hypot(dx, dy);
  let controlA;
  let controlB;

  if (length === 0) {
    controlA = { x: x - radius * 1.65, y: y - radius * 2.45 };
    controlB = { x: x + radius * 1.65, y: y - radius * 2.45 };
  } else {
    const offset = bend * Math.min(1, length / 85);
    const normalX = -dy / length * offset;
    const normalY = dx / length * offset;
    controlA = { x: x + dx * .25 + normalX, y: y + dy * .25 + normalY };
    controlB = { x: target.x - dx * .25 + normalX, y: target.y - dy * .25 + normalY };
  }

  const start = radialPoint(source, controlA, radius + 1);
  const end = radialPoint(target, controlB, target.radius + 2);
  const tipRadius = Math.min(8, target.radius * .42);
  const angle = Math.atan2(end.y - controlB.y, end.x - controlB.x);
  const stem = {
    x: end.x - Math.cos(angle) * (tipRadius - 1),
    y: end.y - Math.sin(angle) * (tipRadius - 1),
  };

  context.beginPath();
  context.moveTo(start.x, start.y);
  context.bezierCurveTo(controlA.x, controlA.y, controlB.x, controlB.y, stem.x, stem.y);
  context.stroke();
  context.beginPath();
  context.moveTo(end.x, end.y);
  context.lineTo(stem.x + Math.sin(angle) * tipRadius * .48, stem.y - Math.cos(angle) * tipRadius * .48);
  context.lineTo(stem.x - Math.sin(angle) * tipRadius * .48, stem.y + Math.cos(angle) * tipRadius * .48);
  context.closePath();
  context.fill();
}

export class KripkeGraphView {
  constructor({ viewport, canvas, nodes, tools, message, onSelect }) {
    Object.assign(this, { viewport, canvas, nodes, tools, message, onSelect });
    this.context = canvas.getContext("2d");
    this.nodeButtons = new Map();
    this.screenPoints = new Map();
    this.model = null;
    this.zoom = 1;
    this.offset = { x: 0, y: 0 };

    tools.addEventListener("click", (event) => {
      const action = event.target.closest("[data-graph-action]")?.dataset.graphAction;
      if (action === "fit") this.fit();
      if (action === "in" || action === "out") {
        const previous = this.zoom;
        const next = previous * (action === "in" ? 1.25 : .8);
        this.zoom = Math.max(.65, Math.min(8, next));
        this.offset.x *= this.zoom / previous;
        this.offset.y *= this.zoom / previous;
        this.scheduleDraw();
      }
    });

    viewport.addEventListener("pointerdown", (event) => {
      if (!this.model || event.button !== 0 || event.target !== viewport) return;
      this.drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
      viewport.setPointerCapture(event.pointerId);
      viewport.classList.add("is-dragging");
    });
    viewport.addEventListener("pointermove", (event) => {
      if (this.drag?.id !== event.pointerId) return;
      this.offset.x += event.clientX - this.drag.x;
      this.offset.y += event.clientY - this.drag.y;
      Object.assign(this.drag, { x: event.clientX, y: event.clientY });
      this.scheduleDraw();
    });
    viewport.addEventListener("lostpointercapture", () => {
      this.drag = null;
      viewport.classList.remove("is-dragging");
    });
    nodes.addEventListener("focusin", (event) => {
      const point = this.screenPoints.get(event.target.dataset.state);
      if (!point) return;
      const { clientWidth: width, clientHeight: height } = viewport;
      if (point.x < 32 || point.x > width - 32 || point.y < 32 || point.y > height - 32) {
        this.offset.x += width / 2 - point.x;
        this.offset.y += height / 2 - point.y;
        this.scheduleDraw();
      }
    });

    new ResizeObserver(() => this.scheduleDraw()).observe(viewport);
  }

  setModel(model, emptyMessage) {
    this.message.textContent = emptyMessage ?? "";
    this.message.hidden = Boolean(model);
    this.tools.hidden = !model;
    this.viewport.classList.toggle("has-model", Boolean(model));
    this.model = model;
    this.nodeButtons.clear();
    this.nodes.replaceChildren();
    this.selected = null;
    this.onSelect(null);

    this.layout = model ? positionStates(model) : null;
    this.captionMode = Boolean(model?.states.some(({ id }) => Array.from(id).length > 5));
    this.viewport.classList.toggle("has-captions", this.captionMode);
    if (model) {
      const fragment = document.createDocumentFragment();
      for (const state of model.states) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "ctl-node";
        button.dataset.state = state.id;
        button.classList.toggle("is-initial", state.initial);
        button.setAttribute("aria-pressed", "false");

        const name = document.createElement("span");
        name.className = "ctl-node-name";
        const caption = document.createElement("span");
        if (this.captionMode) {
          name.classList.add("ctl-node-status");
          name.setAttribute("aria-hidden", "true");
          caption.className = "ctl-node-caption";
          caption.textContent = state.id.replaceAll("_", " ");
          caption.title = state.id;
        } else {
          name.textContent = state.id;
          caption.className = "ctl-node-labels";
          caption.textContent = state.labels.join(", ") || "∅";
        }
        button.append(name, caption);

        button.addEventListener("click", () => {
          const previous = this.nodeButtons.get(this.selected);
          previous?.setAttribute("aria-pressed", "false");
          this.selected = this.selected === state.id ? null : state.id;
          button.setAttribute("aria-pressed", String(this.selected !== null));
          this.onSelect(this.selected ? state : null);
        });
        this.nodeButtons.set(state.id, button);
        fragment.append(button);
      }
      this.nodes.append(fragment);
    }
    this.fit();
  }

  showSatisfaction(check) {
    if (!this.model) return;
    const satisfying = check && !check.error ? new Set(check.satisfying) : null;
    for (const state of this.model.states) {
      const button = this.nodeButtons.get(state.id);
      const status = satisfying ? satisfying.has(state.id) : null;
      button.classList.toggle("is-true", status === true);
      button.classList.toggle("is-false", status === false);
      if (this.captionMode) {
        button.firstElementChild.textContent = status === null ? "·" : status ? "✓" : "×";
      }

      const description = [state.id];
      if (state.initial) description.push("начальное состояние");
      if (status !== null) description.push(status ? "формула истинна" : "формула ложна");
      if (state.labels.length) description.push("пометки " + state.labels.join(", "));
      button.setAttribute("aria-label", description.join(", "));
    }
  }

  fit() {
    this.zoom = 1;
    this.offset = { x: 0, y: 0 };
    this.scheduleDraw();
  }

  scheduleDraw() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  draw() {
    const { clientWidth: width, clientHeight: height } = this.viewport;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.round(width * ratio);
    const ch = Math.round(height * ratio);
    if (this.canvas.width !== cw) this.canvas.width = cw;
    if (this.canvas.height !== ch) this.canvas.height = ch;
    const context = this.context;
    if (context) {
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
    }
    this.screenPoints.clear();
    if (!this.layout || !width || !height) return;

    const { points, links, width: spanX, height: spanY } = this.layout;
    const fitX = Math.min(1.22, (width - Math.min(width * .26, 116)) / (spanX || 1));
    const fitY = Math.min(1.22, (height - Math.min(height * .56, this.captionMode ? 152 : 128)) / (spanY || 1));
    const fitSize = Math.min(fitX, fitY);
    // Keep room below each circle for the name even when the viewport is narrow.
    const scaleX = (this.captionMode ? fitX : fitSize) * this.zoom;
    const scaleY = (this.captionMode ? fitY : fitSize) * this.zoom;
    const nodeScale = Math.max(.5, Math.min(1, fitSize * this.zoom * 2.05));
    if (this.captionMode) {
      const captionWidth = Math.max(70, Math.min(134, fitX * COLUMN_GAP - 6));
      this.viewport.style.setProperty("--ctl-caption-width", captionWidth + "px");
    }
    const radius = parseFloat(getComputedStyle(this.viewport).getPropertyValue("--ctl-node-size")) / 2;

    for (const state of this.model.states) {
      const point = points.get(state.id);
      const x = width / 2 + (point.x - spanX / 2) * scaleX + this.offset.x;
      const y = (height - (this.captionMode ? 8 : 0)) / 2 + (point.y - spanY / 2) * scaleY + this.offset.y;
      this.screenPoints.set(state.id, { x, y, radius: (radius + (state.initial ? 4 : 0)) * nodeScale });
      const node = this.nodeButtons.get(state.id);
      node.style.left = x + "px";
      node.style.top = y + "px";
      node.style.scale = nodeScale;
    }

    if (!context) return;
    const edgeColor = getComputedStyle(this.canvas).color;
    context.strokeStyle = edgeColor;
    context.fillStyle = edgeColor;
    context.lineWidth = 1.4;
    for (const [source, target] of this.model.transitions) {
      const a = this.screenPoints.get(source);
      const b = this.screenPoints.get(target);
      const reverse = links.get(target).to.has(source);
      const bend = a.x === b.x ? 52 : reverse ? 32 : 0;
      drawConnection(context, a, b, bend);
    }
  }
}

