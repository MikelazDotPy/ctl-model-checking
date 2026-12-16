// New documents and explicit auto-arrange use the same positions, in graph units,
// independent of the current zoom, pan, manual placements and CTL verdicts.
export function autoLayout(model, {width, height, captionMode}) {
  const hasLabels = model.states.some(v => v.labels?.length);
  const dense = hasLabels && !captionMode && model.states.length >= 8;
  const dx = dense ? 192 : 148, dy = captionMode ? 158 : dense ? 182 : hasLabels ? 152 : 119;
  const roomX = Math.max(1, width - (captionMode ? Math.min(width/3,142) : Math.min(width*.26,116)));
  const roomY = Math.max(1, height - Math.min(height * .56, captionMode ? 166 : 128));
  const aspect = roomX * dy / (roomY * dx);
  const crowding = (w, h) => Math.max(w * dx / roomX, h * dy / roomY);
  const nodes = new Map(model.states.map(({id, initial}, order) =>
    [id, {id, initial, order, neighbours: new Set(), incoming: 0, successors: new Set()}]));
  // A self-loop needs routing space but doesn't constrain the ranks. Opposing
  // arrows count once towards the distance between their two endpoints.
  for (const [from, to] of model.transitions) {
    const a = nodes.get(from), b = nodes.get(to);
    if (a === b) { a.loop = true; continue; }
    a.neighbours.add(b); b.neighbours.add(a);
    a.successors.add(b); b.incoming++;
  }

  const blocks = [];
  for (const node of nodes.values()) {
    if (node.visited) continue;
    const group = [node];
    node.visited = true;
    for (const current of group) {
      for (const next of current.neighbours) {
        if (next.visited) continue;
        next.visited = true;
        group.push(next);
      }
    }
    group.sort((a,b)=>a.order-b.order);
    const start = group.find(v => v.initial) || group.find(v => !v.incoming) || group[0];
    const hub = group.find(v => v.neighbours.size === group.length - 1);
    let points;
    if (group.every(v => v.neighbours.size === 2 && v.incoming && v.successors.size)) {
      // Walk a cycle in graph order, not declaration order, so its closing
      // transition is also a short edge instead of crossing the whole drawing.
      const ring = [start];
      while (ring.length < group.length) {
        const last = ring[ring.length - 1];
        const neighbours=[...last.neighbours].filter(v=>v!==ring[ring.length-2]);
        ring.push(neighbours.find(v=>last.successors.has(v) && v!==start) ?? neighbours.find(v=>v!==start));
      }
      points = circle(ring);
    } else if (hub && group.length >= 6 && group.every(v => v === hub || v.neighbours.size === 1)) {
      points = circle([...hub.neighbours], 1.42);
      points.push({id:hub.id, x:0, y:0});
    } else {
      const layers = ranks(group, start);
      const depth = layers.length;
      const span = layers.reduce((max, layer) => Math.max(max, layer.length), 0);
      const nested = nestedSplit(layers);
      if (nested && crowding(depth-2,1.3)<2.05) {
        // A fork with a shortcut between its ends needs one of its two
        // middle states *inside* the triangular face, not on the same
        // straight row. Keep the opposite side free for the shortcut.
        const {inner,outer} = nested;
        const fold = depth===4 && crowding(depth-1,1)>1.3 && layers[3].length===1
          && layers[3][0].neighbours.size===1;
        points=layers.flatMap((layer,x)=>layer.map(v=>({
          id:v.id, x:fold && x===3 ? 2.12 : x,
          y:v===inner ? -.34 : v===outer ? -1 : fold && x===3 ? -.84 : 0
        })));
      } else if (span === 1 && depth > 3 && crowding(depth - 1, 0) > 1.14) {
        // Fold a long chain instead of scaling every node down to a dot.
        let columns = depth, best = Infinity;
        for (let cols = 2; cols <= depth; cols++) {
          const rows = Math.ceil(depth / cols);
          const score = Math.max(.82, crowding(cols - 1, rows - 1)) + rows * .035 + (cols * rows - depth) * .02;
          if (score < best) { best = score; columns = cols; }
        }
        points = layers.map(([node], i) => {
          const y = Math.floor(i / columns), offset = i % columns;
          return {id:node.id, x:y % 2 ? columns - 1 - offset : offset, y};
        });
      } else if (span===2 && depth>=4 && layers[1].length===2 && layers[0].length===1
        && layers.slice(2).every(layer=>layer.length===1) && Math.abs(layers[depth-1][0].slot)===.5
        && crowding(depth-1,1)>1.35 && crowding(depth-2,1) < crowding(1,depth-1)*1.85) {
        // A fork followed by a chain can fold the terminal vertex into
        // the unused corner on narrow screens. Keep the two branch rows
        // horizontal rather than running every arrow through a caption.
        points=layers.flatMap((layer,x)=>layer.map(v=>({
          id:v.id, x:Math.min(x,depth-2), y:x===depth-1 ? -v.slot : v.slot
        })));
      } else {
        // Compare both directions; split an unusually large fan into
        // balanced bands instead of squeezing all leaves into a single row.
        let best = Infinity, rotate = false, capacity = span;
        const capacities = new Set([span]);
        for (let n = 2; n <= Math.min(16, Math.ceil(Math.sqrt(span))); n++) {
          capacities.add(n);
          capacities.add(Math.max(2, Math.ceil(span / n)));
        }
        // Splitting the middle of a fan-out / fan-in places leaves in the
        // paths of both hubs. Prefer a single, rotated rank in that case.
        const convergence = layers.some(layer => layer.length === span &&
          layer.every(v => v.incoming && v.successors.size));
        for (const limit of capacities) {
          const length = layers.reduce((n, layer) => n + Math.ceil(layer.length / limit), 0);
          for (const vertical of [false,true]) {
            const scale = vertical ? crowding(limit-1, length-1) : crowding(length-1, limit-1);
            const score = Math.max(.82, scale) + (length-depth)*(convergence ? .95 : .31) + (vertical ? .06 : 0);
            if (score < best) { best = score; rotate = vertical; capacity = limit; }
          }
        }
        // With a wide fan-in and short names, isotropic scaling alone
        // squeezes its two hubs right up against the middle layer. Use
        // the extra room along the flow axis to open the arrival angles.
        const stretch = convergence && !captionMode && depth > 1 && capacity===span
          ? Math.max(1, Math.min(2.5, (span-1)/(depth-1)*(rotate ? 1/aspect : aspect))) : 1;
        let rank = 0;
        points = [];
        for (const layer of layers) {
          const bands = Math.ceil(layer.length / capacity);
          for (let band=0; band<bands; band++, rank++) {
            const from = Math.floor(band * layer.length / bands);
            const to = Math.floor((band+1) * layer.length / bands);
            for (let i=from; i<to; i++) {
              const id = layer[i].id;
              const slot = capacity === span ? layer[i].slot : i - (from+to-1)/2;
              points.push(rotate ? {id, x:slot, y:rank*stretch} : {id, x:rank*stretch, y:slot});
            }
          }
        }
      }
    }
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const p of points) {
      left = Math.min(left,p.x); top = Math.min(top,p.y);
      right = Math.max(right,p.x); bottom = Math.max(bottom,p.y);
    }
    for (const p of points) { p.x -= left; p.y -= top; }
    blocks.push({points, w:right - left, h:bottom - top, initial:!!start.initial});
  }

  // Pack weak components as separate blocks, with a larger gutter between
  // them than between adjacent states in one component.
  blocks.sort((a,b) => b.initial - a.initial || b.h - a.h || b.w - a.w);
  const gap = 1.32;
  const area = blocks.reduce((sum,b) => sum + (b.w + gap) * (b.h + gap), 0);
  const target = Math.sqrt(area * aspect);
  const result = new Map();
  let x = 0, y = 0, rowHeight = 0;
  for (const block of blocks) {
    if (x && x + block.w + gap > target * 1.25) {
      x = 0; y += rowHeight + gap; rowHeight = 0;
    }
    for (const p of block.points) result.set(p.id, {x:(x+p.x)*dx, y:(y+p.y)*dy});
    x += block.w + gap;
    rowHeight = Math.max(rowHeight, block.h);
  }
  return result;
}

function circle(nodes, minRadius = 0) {
  const step = 2 * Math.PI / nodes.length;
  const radius = Math.max(minRadius, .61 / Math.sin(step / 2));
  return nodes.map(({id}, i) => ({
    id, x:-radius * Math.cos(i * step), y:-radius * Math.sin(i * step)
  }));
}

// A complete four-node block spanning three ranks. In its straight-line
// planar embedding the continuing branch lies inside the triangle between
// the two ends and the secondary branch. Use this only for an isolated
// two-way split; more complex ranks still use the general compactor.
function nestedSplit(layers) {
  const splits=layers.flatMap((layer,i)=>layer.length>1 ? [i] : []);
  if (splits.length!==1) return null;
  const [at]=splits;
  if (at===0 || at===layers.length-1 || layers[at].length!==2) return null;
  const [before]=layers[at-1], [after]=layers[at+1];
  if (!before.neighbours.has(after)) return null;
  const pair=layers[at];
  if (!pair[0].neighbours.has(pair[1]) ||
      pair.some(v=>!before.neighbours.has(v) || !after.neighbours.has(v))) return null;
  const [inner,outer]=[...pair].sort((a,b)=>b.forward-a.forward || a.order-b.order);
  return {inner,outer};
}

// Prefer the first declared initial state even when a return transition
// makes it part of a cycle. Other initial states reachable from this one
// are ordinary ranks, not independent entry columns.
function ranks(group, start) {
  const layers=[];
  const sources=group.filter(v=>!v.incoming);
  for (const seed of [start,...sources,...group]) {
    if (seed.rank!==undefined) continue;
    const queue=[seed];
    seed.rank=0;
    for (const v of queue) {
      (layers[v.rank] ??= []).push(v);
      for (const next of [...v.successors].sort((a,b)=>a.order-b.order)) {
        if (next.rank!==undefined) continue;
        next.rank=v.rank+1;
        queue.push(next);
      }
    }
  }
  function position(layer) {
    layer.forEach((v, i) => { v.slot = i - (layer.length - 1)/2; });
  }
  for (const layer of layers) {
    // Transitions within one layer don't enter the barycentre. Start
    // at a peripheral peer and traverse its neighbours in degree order
    // so tied siblings joined by an edge finish next to one another.
    if (layer.length > 2) {
      const byDegree=(a,b)=>a.peers.length-b.peers.length;
      for (const v of layer) v.peers=[...v.neighbours].filter(n=>n.rank===v.rank);
      const ordered=new Set();
      for (const first of [...layer].sort(byDegree)) {
        if (ordered.has(first)) continue;
        const queue=[first];
        ordered.add(first);
        for (const node of queue) for (const peer of node.peers.sort(byDegree)) {
          if (!ordered.has(peer)) { ordered.add(peer); queue.push(peer); }
        }
      }
      let i=0;
      for (const v of ordered) layer[i++]=v;
    }
    position(layer);
    for (const v of layer) {
      v.forward = 0;
      for (const next of v.successors) if (next.rank === v.rank+1) v.forward++;
    }
  }
  for (const step of [1,-1,1]) {
    const first = step > 0 ? 1 : layers.length - 2;
    for (let i=first; i>=0 && i<layers.length; i+=step) {
      const layer = layers[i];
      for (const v of layer) {
        let sum = 0, n = 0;
        for (const other of v.neighbours) {
          if (other.rank === i - step) { sum += other.slot; n++; }
        }
        v.centre = n ? sum/n : v.slot;
      }
      layer.sort((a,b) => a.centre - b.centre || b.forward - a.forward);
      position(layer);
    }
  }
  // Keep the main branch straight through a split. If two children are
  // themselves linked, align the parent with the continuing branch, not
  // the side branch. The side branch and its return now form a triangle
  // instead of forcing a long arc around the incoming diagonal.
  for (let i=0; i<layers.length; i++) {
    if (layers[i].length !== 1) continue;
    const node = layers[i][0];
    const parents = (layers[i-1] || []).filter(v => v.successors.has(node));
    const children = (layers[i+1] || []).filter(v => node.successors.has(v));
    if (parents.length) node.slot = parents.reduce((sum,v) => sum + v.slot, 0) / parents.length;
    else if (children.length === 2 && children[0].neighbours.has(children[1]))
      node.slot = children[0].forward >= children[1].forward ? children[0].slot : children[1].slot;
  }
  return layers;
}
