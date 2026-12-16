import { autoLayout } from "./layout.js";

const COLUMN_GAP = 148;
const ROW_GAP = 119;

function positionStates(model, viewport, captionMode) {
  const links = new Map(
    model.states.map(({ id }) => [id, { from: new Set(), to: new Set() }])
  );
  for (const [source, target] of model.transitions) {
    links.get(source).to.add(target);
    if (source !== target) links.get(target).from.add(source);
  }
  return {links, points:autoLayout(model, {
    width:viewport.clientWidth, height:viewport.clientHeight, captionMode
  })};
}

// Keep captions outside the drawing. In particular, adding or retargeting
// a transition cannot flip a caption between its preview and the drop.
function captionAbove(point, scene) {
  return point.y < scene.oy - 1;
}

function radialPoint(center, reference, distance) {
  const dx = reference.x - center.x;
  const dy = reference.y - center.y;
  const scale = distance / (Math.hypot(dx, dy) || 1);
  return { x: center.x + dx * scale, y: center.y + dy * scale };
}

// A transition has one curve, shared by the visible arrow, its wider hit area,
// the keyboard target and the drag preview. All coordinates are CSS pixels.
const svgElement = (name, cls) => {
  const item = document.createElementNS("http://www.w3.org/2000/svg", name);
  item.setAttribute("class", cls);
  return item;
};
const distance = (a,b) => Math.hypot(a.x-b.x, a.y-b.y);
const xy = (p) => p.x.toFixed(3) + " " + p.y.toFixed(3);
const between = (a,b,t) => ({x:a.x+(b.x-a.x)*t, y:a.y+(b.y-a.y)*t});

// Stop bending *before* the chevron. With a single cubic ending at the tip,
// the tangent at t=1 is correct but the last few pixels of the shaft can
// visibly bend towards one wing. The cubic and the short final line now
// share a tangent, perpendicular to the target circle.
function arrow(start,c1,c2,tip,target=null) {
  const chord=distance(start,tip);
  const size=Math.min(8.5,chord*.46);
  const neck=target ? radialPoint(tip,target,-size) : radialPoint(tip,start,size);
  const direct=!target || (Math.abs(distance(start,neck)+size-chord)<.001 &&
    Math.abs(distance(start,c1)+distance(c1,tip)-chord)<.001);
  if (direct) {
    // Even when the two rims nearly touch, don't let either control point
    // overshoot the remaining shaft and turn the curve back on itself.
    c1=between(start,neck,1/3);
    c2=between(start,neck,2/3);
  } else {
    const required=size+Math.min(8,chord*.17);
    const reach=distance(c2,target)-distance(tip,target);
    c2=radialPoint(tip,target,-Math.max(required,reach));
  }
  const body=(distance(start,neck)+distance(start,c1)+distance(c1,c2)+distance(c2,neck))/2;
  const split=body/(body+size || 1);
  return {start,c1,c2,neck,tip,split};
}

function curvePoint({start,c1,c2,neck,tip,split},t) {
  if (t>=split) return between(neck,tip,(t-split)/(1-split || 1));
  t/=split;
  const u=1-t, a=u*u*u, b=3*t*u*u, c=3*t*t*u, d=t*t*t;
  return {x:a*start.x+b*c1.x+c*c2.x+d*neck.x, y:a*start.y+b*c1.y+c*c2.y+d*neck.y};
}

// Rebuild a coarse occupancy map only when geometry changes. Short direct
// links and loops reserve their lanes first; a link skipping a vertex must
// go around both that vertex and its caption, not over two shorter links.
class RoutingMap {
  constructor(w,h,points) {
    // The logical canvas can extend beyond its fitted rectangle after the
    // user pans to empty space and drops a new vertex there.
    const box=boundsOf(points);
    this.left=box.left<24 ? Math.floor((box.left-96)/4)*4 : 0;
    this.top=box.top<24 ? Math.floor((box.top-96)/4)*4 : 0;
    this.w=box.left+box.width>w-24 ? box.left+box.width+96 : w;
    this.h=box.top+box.height>h-24 ? box.top+box.height+96 : h;
    this.cols=Math.ceil((this.w-this.left)/4);
    this.rows=Math.ceil((this.h-this.top)/4);
    const cells=this.cols*this.rows;
    this.cost=cells<2_000_000 ? new Float32Array(cells) : Object.create(null);
    this.outgoing=new Map();
    this.arrivals=new Map();
    for (const p of points.values()) {
      this.mark(p.x,p.y,p.radius+2,8000);
      if (p.caption) {
        const {x,y,width,height}=p.caption;
        this.mark(x+width/2,y+height/2,width/2+1,8000,height/2+1);
      }
    }
  }

  mark(x,y,rx,cost,ry) {
    x-=this.left; y-=this.top;
    const top=Math.max(0,Math.floor((y-(ry??rx))/4)), bottom=Math.min(this.rows-1,Math.floor((y+(ry??rx))/4));
    const left=Math.max(0,Math.floor((x-rx)/4)), right=Math.min(this.cols-1,Math.floor((x+rx)/4));
    for (let j=top;j<=bottom;j++) for (let i=left;i<=right;i++) {
      if (ry==null && (i*4+2-x)**2+(j*4+2-y)**2>rx*rx) continue;
      const k=j*this.cols+i;
      this.cost[k]=Math.max(this.cost[k] || 0,cost);
    }
  }

  at(x,y) {
    if (x<this.left+4 || y<this.top+4 || x>this.w-4 || y>this.h-4) return 1700;
    return this.cost[Math.floor((y-this.top)/4)*this.cols+Math.floor((x-this.left)/4)] || 0;
  }

  score(curve, limit=Infinity, reserve=false) {
    const {start,c1,c2,tip}=curve;
    const steps=clamp(Math.ceil((distance(start,c1)+distance(c1,c2)+distance(c2,tip))/4),8,220);
    let previous=start, score=0;
    for (let i=0;i<=steps;i++) {
      const p=curvePoint(curve,i/steps);
      if (reserve) {
        this.mark(p.x,p.y,8,7);
        this.mark(p.x,p.y,4,26);
        // Crossing a centreline costs more than a modest detour.
        this.mark(p.x,p.y,2.7,700);
      } else {
        score+=distance(previous,p)+this.at(p.x,p.y)*(i<2 || i>=steps-2 ? 4 : 1);
        if (score>=limit) return score;
        previous=p;
      }
    }
    if (reserve) {
      this.mark(start.x,start.y,10,70);
      this.mark(tip.x,tip.y,13,100);
    }
    return score;
  }

  reserve(a,b,curve) {
    this.score(curve,Infinity,true);
    if (!this.outgoing.has(a)) this.outgoing.set(a,new Map());
    this.outgoing.get(a).set(b,curve);
    if (!this.arrivals.has(b)) this.arrivals.set(b,[]);
    this.arrivals.get(b).push(curve.tip);
  }

  route(a,b,reciprocal=false) {
    let best, least=Infinity;
    const opposite=this.outgoing.get(b)?.get(a);
    const reverseMid=opposite && curvePoint(opposite,.5);
    // Separate incoming tips by their actual positions on the circle, not
    // just the rounded grid cells occupied by their curves.
    const arrivals=this.arrivals.get(b) ?? [];
    const gap=Math.min(20,b.radius*.6+3);
    const shortfall=tip=>{
      let nearest=gap;
      for (const other of arrivals) nearest=Math.min(nearest,distance(tip,other));
      return gap-nearest;
    };
    const offer=(c1,c2,bias=0) => {
      const start=radialPoint(a,c1,a.radius+5), tip=radialPoint(b,c2,b.radius+6);
      if (distance(a,c1)<a.radius+7) c1=radialPoint(a,c1,a.radius+7);
      const candidate=arrow(start,c1,c2,tip,b);
      bias+=shortfall(tip)**2*14;
      // A reverse arrow must have its own selectable lane even in a dense
      // column where the label next door leaves very little room.
      if (reverseMid) bias+=Math.max(0,26-distance(curvePoint(candidate,.5),reverseMid))**2*40;
      const score=this.score(candidate,least-bias)+bias;
      if (score<least) { best=candidate; least=score; }
    };
    if (a===b) {
      // Fit a self-loop in a *free sector*. A broad arch above a vertex
      // looks best in isolation, but a narrower petal also fits between
      // adjacent links without crossing a spoke or clipping a caption.
      const r=Math.max(a.radius,15);
      const spokes=[...arrivals];
      for (const curve of this.outgoing.get(a)?.values() ?? []) spokes.push(curve.start);
      const directions=spokes.map(p=>radialPoint(a,p,1));
      for (const [reach,spread] of [[2.35,1.65],[2.25,1.1],[2.1,.72],[2,.54]]) {
        const sector=Math.cos(Math.atan2(spread,reach)+.12);
        for (const turn of [0,6,-6,12,3,-3,9,-9,1,-1,2,-2,4,-4,5,-5,7,-7,8,-8,10,-10,11,-11]) {
          const angle=turn*Math.PI/12;
          const x=Math.sin(angle), y=-Math.cos(angle);
          const cut=directions.some(p=>x*(p.x-a.x)+y*(p.y-a.y)>sector);
          const control=sign=>({x:a.x+r*(x*reach+sign*y*spread), y:a.y+r*(y*reach-sign*x*spread)});
          const rotate=turn%6===0 ? 0 : turn%3===0 ? 5 : 12;
          const bias=(cut ? 5000 : 0)+(1.65-spread)*r*1.95+rotate+Math.abs(turn)*.4;
          if (bias>=least) continue;
          offer(control(1),control(-1),bias);
          if (!turn && spread===1.65 && least<r*5.2) return best;
          offer(control(-1),control(1),bias+1);
        }
        if (least<r*5.2) break;
      }
    } else {
      const dx=b.x-a.x, dy=b.y-a.y, len=Math.hypot(dx,dy)||1;
      const nx=-dy/len, ny=dx/len;
      const arc=(height,inset,other=inset) => offer(
        {x:a.x+dx*inset+nx*height, y:a.y+dy*inset+ny*height},
        {x:b.x-dx*other+nx*height, y:b.y-dy*other+ny*height});
      if (reciprocal && len>a.radius+b.radius+24) {
        // Two shallow, opposite lanes have a predictable gap even on a
        // long span. A fixed fraction of the full length makes a pair of
        // otherwise straight transitions bulge out through other states.
        const lane=Math.min(11,Math.min(a.radius,b.radius)*.42);
        const reach=Math.min(30,(len-a.radius-b.radius-11)/3);
        for (const side of [1,-1]) {
          const anchor=(p,q,margin)=>{
            const r=p.radius+margin;
            const onAxis=radialPoint(p,q,Math.sqrt(r*r-lane*lane));
            return radialPoint(p,{x:onAxis.x+nx*side*lane,y:onAxis.y+ny*side*lane},r+reach);
          };
          offer(anchor(a,b,5),anchor(b,a,6));
          if (least<len-a.radius-b.radius) return best;
        }
      }
      if (!reciprocal && len>a.radius+b.radius+18) {
        // Use control points past both rims, even for closely spaced nodes.
        const inset=(len-a.radius-b.radius-11)/3;
        offer(radialPoint(a,b,a.radius+5+inset),radialPoint(b,a,b.radius+6+inset));
        if (least<len-a.radius-b.radius) return best;
      }
      // In a column the departure or arrival must wrap around the upper
      // state's own caption. Flatten the middle of the curve into the narrow
      // corridor between columns, regardless of which way the arrow points.
      const upper=dy>0?a:b, lower=dy>0?b:a;
      // After a drag, the lower vertex can be off-axis. Follow a lane
      // beside the upper caption, then turn into the free side of the lower
      // vertex rather than doubling back towards an occupied arrowhead.
      if (upper.caption && Math.abs(dx)>=6 && Math.abs(dx)<Math.abs(dy)*.95) {
        const side=Math.sign(lower.x-upper.x);
        for (const gap of [5,10,18]) {
          const offset=Math.max(upper.caption.width/2+gap,upper.radius+10);
          const lane=upper.x+side*offset;
          for (const incline of [.16,.23,.3]) {
            const start={x:lane+side*(offset-upper.radius-5)*1.3,y:upper.y+incline*len};
            for (const shift of [-12,0,12,24]) {
              const end={x:lane+side*shift,y:lower.y-len*.28};
              if (dy>0) offer(start,end);
              else offer(end,start);
            }
          }
        }
      }
      if (Math.abs(dx)<6 && upper.caption?.y>upper.y && len>upper.radius+lower.radius+24) {
        const half=upper.caption.width/2;
        for (const gap of [6,4,9,15,24]) for (const side of [-1,1]) {
          const lane=Math.max(half+gap,upper.radius+10);
          for (const [first,last] of [[.16,0],[.22,0],[.16,.16],[.22,.22],[-.10,-.10],[0,0]]) {
            const start={x:upper.x+side*(lane+(lane-upper.radius-5)*(.85+first*4)),y:upper.y+first*len};
            const end={x:lower.x+side*lane,y:lower.y-last*len};
            if (dy>0) offer(start,end);
            else offer(end,start);
          }
          if (least<len+4) return best;
        }
      }
      const min=Math.max(24, Math.min(50,len*.16), len<a.radius+b.radius+18 ? 44 : 0);
      for (const bend of [min, 32, 44, 58, 84, 112, 150, 196, 260]) {
        for (const side of [1,-1]) {
          arc(side*bend,.32);
          // Leave nearly horizontally for a vertical link near a caption.
          if (Math.abs(dy)>Math.abs(dx) || bend>=84) arc(side*bend,.035);
          if (bend>=58 && len>125) arc(side*bend,.51);
        }
        if (least<Math.hypot(len,bend*1.5)-a.radius-b.radius+4) break;
      }
      // Clashes at a shared rim often need just one end to turn. A
      // symmetric bend moves both ends and can cross a neighbouring edge.
      if (least>len-a.radius-b.radius+24) {
        const heading=Math.atan2(dy,dx);
        const pointAt=(p,angle,reach)=>({x:p.x+Math.cos(angle)*reach,y:p.y+Math.sin(angle)*reach});
        const r1=Math.max(a.radius+9,len*.42), r2=Math.max(b.radius+16,len*.42);
        for (const angle of [.22,.42,.65,.88,1.12,1.4]) for (const sign of [-1,1]) {
          const d=angle*sign;
          const p=pointAt(a,heading+d,r1), q=pointAt(b,heading+Math.PI-d,r2);
          offer(p,pointAt(b,heading+Math.PI+Math.sign(d)*.15,r2),angle*6);
          offer(pointAt(a,heading-Math.sign(d)*.15,r1),q,angle*6);
          offer(p,q,angle*8);
          offer(p,pointAt(b,heading+Math.PI-d*.5,r2),angle*8);
          offer(pointAt(a,heading+d*.5,r1),q,angle*8);
        }
      }
      // Blocked long spans get a candidate around either side of the
      // bounding boxes. Use the same axis for both controls, and keep
      // the ends independently movable so the arrow can arrive beside
      // a caption even if only one of its endpoints is crowded.
      if (least>len-a.radius-b.radius+45 && len>100) {
        const majorX=Math.abs(dx)>=Math.abs(dy);
        const along=majorX ? "x" : "y", across=majorX ? "y" : "x";
        const shift=(b[along]-a[along])*.32;
        for (const side of [-1,1]) {
          const nearest=side<0 ? Math.min(a[across],b[across]) : Math.max(a[across],b[across]);
          for (const lift of [44,68,95,126,160,210,270]) {
            const rail=nearest+side*lift;
            const p={[along]:a[along]+shift,[across]:rail};
            const q={[along]:b[along]-shift,[across]:rail};
            offer(p,q,lift*.08);
            for (const mix of [.24,.46,.70]) {
              offer({...p,[across]:a[across]+(rail-a[across])*mix},q,lift*.1);
              offer(p,{...q,[across]:b[across]+(rail-b[across])*mix},lift*.1);
            }
          }
        }
      }
      // A busy endpoint may only have free space on the far side. Give the
      // incoming and outgoing tangents independent angles before accepting a clash.
      if (least>len+90) {
        for (const h of [60,-60,92,-92,136,-136,200,-200]) {
          arc(h,-.16,.33); arc(h,.33,-.16); arc(h,.03,.43); arc(h,.43,.03);
        }
      }
    }
    if (a!==b && best && shortfall(best.tip)>0) {
      // Fan out the final approach only when a shared destination is busy.
      // Keep the original departure and test both sides against all obstacles.
      const {c1,c2}=best;
      const angle=Math.atan2(c2.y-b.y,c2.x-b.x), r=distance(c2,b);
      for (const shift of [.28,-.28,.54,-.54,.8,-.8]) {
        offer(c1,{x:b.x+r*Math.cos(angle+shift), y:b.y+r*Math.sin(angle+shift)});
      }
    }
    return best;
  }
}

function edgeElement(from,to) {
  const group=svgElement("g","ctl-edge");
  const hit=svgElement("path","ctl-edge-hit");
  hit.dataset.from=from; hit.dataset.to=to;
  hit.setAttribute("role","button");
  hit.setAttribute("vector-effect","non-scaling-stroke");
  hit.setAttribute("aria-label","Переход " + from + " → " + to);
  hit.setAttribute("aria-keyshortcuts","Delete Backspace");
  const stroke=svgElement("path","ctl-edge-line");
  const head=svgElement("path","ctl-edge-tip");
  group.append(hit,stroke,head);
  return {from,to,group,hit,stroke,head};
}

function setCurve(edge,curve) {
  edge.curve=curve;
  edge.samples=null;
  const {start,c1,c2,neck,tip}=curve;
  const path="M"+xy(start)+" C"+xy(c1)+" "+xy(c2)+" "+xy(neck)+" L"+xy(tip);
  // Mirror the two wings about the shaft's final straight segment.
  const x=(tip.y-neck.y)*.48, y=(neck.x-tip.x)*.48;
  const left=xy({x:neck.x+x,y:neck.y+y}), right=xy({x:neck.x-x,y:neck.y-y});
  edge.hit.setAttribute("d",path);
  edge.stroke.setAttribute("d",path);
  edge.head.setAttribute("d","M"+left+" L"+xy(tip)+" "+right);
}

// The camera and user placements live in graph space; they never enter the Kripke model.
function boundsOf(points) {
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (const {x, y} of points.values()) {
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  return points.size ? { left, top, width: right - left, height: bottom - top }
    : { left: 0, top: 0, width: 0, height: 0 };
}

function freePlace(preferred, occupied) {
  const available = (p) => !occupied.some((other) =>
    Math.abs(other.x - p.x) < COLUMN_GAP * .57 && Math.abs(other.y - p.y) < ROW_GAP * .73);
  if (available(preferred)) return preferred;
  // Only new vertices enter this loop; existing ones never jump when an edge changes.
  for (let ring = 1; ; ring++) {
    for (let y = -ring; y <= ring; y++) for (let x = -ring; x <= ring; x++) {
      if (Math.max(Math.abs(x), Math.abs(y)) !== ring) continue;
      const p = { x: preferred.x + x * COLUMN_GAP, y: preferred.y + y * ROW_GAP };
      if (available(p)) return p;
    }
  }
}

function makePort(id) {
  const port = document.createElement("button");
  port.type = "button";
  port.className = "ctl-edge-handle";
  port.dataset.edgeHandle = id;
  port.setAttribute("aria-label", "Провести переход из " + id);
  port.title = "Провести переход: тяните к состоянию или выберите его щелчком";
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", "16"); svg.setAttribute("height", "16");
  svg.setAttribute("viewBox", "0 0 16 16"); svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", "M3 8H13M8 3V13");
  path.setAttribute("fill", "none"); path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "2"); path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round"); svg.append(path); port.append(svg);
  return port;
}

const nodeId = (element) => element?.closest?.("[data-state]")?.dataset.state;
const portId = (element) => element?.closest?.("[data-edge-handle]")?.dataset.edgeHandle;
const idAt = (element) => nodeId(element) ?? portId(element);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export class KripkeGraphView {
  constructor({ viewport, arrows, edgeTools, nodes, tools, message, onSelect }) {
    Object.assign(this, { viewport, arrows, edgeTools, nodes, tools, message, onSelect });
    this.edgeHits=new WeakMap();
    this.graphPoints=new Map();
    arrows.style.transformOrigin=nodes.style.transformOrigin="0 0";
    this.edges=[];
    this.preview=edgeElement("","");
    // Keep an underlay on the live stroke: a dragged arrow stays readable
    // even if its direction coincides with another edge.
    const underlay = svgElement("path","ctl-edge-underlay");
    this.preview.hit.replaceWith(underlay);
    this.preview.hit = underlay;
    this.preview.group.setAttribute("class","ctl-edge ctl-edge-preview");
    this.preview.group.setAttribute("aria-hidden","true");
    this.edgeTools.addEventListener("keydown",event=>{
      if (event.key==="Escape") {
        event.preventDefault(); this.clearEdge(); viewport.focus({preventScroll:true});
      } else if (event.key==="Delete" || event.key==="Backspace") {
        event.preventDefault(); this.editEdge("remove");
      }
    });
    this.edgeTools.addEventListener("click",event=>{
      this.editEdge(event.target.closest("[data-edge-action]")?.dataset.edgeAction);
    });
    this.nodeButtons = new Map(); this.ports = new Map();
    this.verdictMarks = new Map(); this.screenPoints = new Map();
    this.positions = new Map(); this.pendingPositions = new Map();
    this.model = null; this.editable = false;
    this.zoom = 1; this.offset = {x: 0, y: 0};
    this.viewport.setAttribute("role", "group");
    this.viewport.setAttribute("aria-label", "Полотно графа состояний");
    tools.addEventListener("click", (event) => {
      const action = event.target.closest("[data-graph-action]")?.dataset.graphAction;
      if (action === "fit") this.fit();
      if (action === "arrange" && this.model) this.autoArrange();
      if (action === "in" || action === "out") {
        const previous = this.zoom;
        this.zoom = clamp(previous * (action === "in" ? 1.25 : .8), .65, 8);
        this.offset.x *= this.zoom / previous; this.offset.y *= this.zoom / previous;
        this.viewLocked = true; this.scheduleDraw();
      }
    });
    this.bindGestures();
    new ResizeObserver(() => this.scheduleDraw()).observe(viewport);
  }

  emit(name, detail) {
    this.viewport.dispatchEvent(new CustomEvent("ctl:graph-" + name, { bubbles: true, detail }));
  }

  setEditable(value) {
    this.editable = Boolean(value);
    this.viewport.classList.toggle("is-editable", this.editable);
    this.viewport.dataset.editable = String(this.editable);
    this.viewport.tabIndex = this.editable ? 0 : -1;
    this.viewport.setAttribute("aria-keyshortcuts", this.editable ? "Shift+F10" : "");
    for (const [id, port] of this.ports) {
      port.hidden = !this.editable;
      if (this.editable) this.nodeButtons.get(id).setAttribute("aria-haspopup", "dialog");
      else this.nodeButtons.get(id).removeAttribute("aria-haspopup");
    }
    for (const edge of this.edges) {
      edge.hit.setAttribute("tabindex",this.editable?"0":"-1");
      edge.hit.setAttribute("aria-disabled",String(!this.editable));
    }
    if (!this.editable) { this.stopGesture(true); this.cancelConnection(); this.clearEdge(); }
    else if (this.ports.size) this.scheduleDraw();
    this.refreshPorts();
  }

  sampleEdge(edge) {
    if (!edge.curve) return [];
    if (!edge.samples) {
      const {start,c1,c2,neck,tip}=edge.curve;
      const count=clamp(Math.ceil((distance(start,c1)+distance(c1,c2)+distance(c2,neck)+distance(neck,tip))/2),16,400);
      edge.samples=Array.from({length:count+1},(_,i)=>({t:i/count,...curvePoint(edge.curve,i/count)}));
    }
    return edge.samples;
  }

  nearestEdgePoint(edge, point) {
    let best={t:.5,d:Infinity};
    const samples=this.sampleEdge(edge);
    for (let i=1;i<samples.length;i++) {
      const a=samples[i-1], b=samples[i], dx=b.x-a.x, dy=b.y-a.y;
      const u=clamp(((point.x-a.x)*dx+(point.y-a.y)*dy)/(dx*dx+dy*dy || 1),0,1);
      const d=(point.x-a.x-u*dx)**2+(point.y-a.y-u*dy)**2;
      if (d<best.d) best={t:a.t+u*(b.t-a.t),d};
    }
    return best;
  }

  edgeAt(element,event) {
    if (!this.editable || this.connection) return null;
    const hit=this.edgeHits.get(element);
    if (!hit || !event) return hit;
    // At crossings, use the visible centreline, not the stacking order.
    const candidates=document.elementsFromPoint(event.clientX,event.clientY)
      .map(item=>this.edgeHits.get(item)).filter(Boolean);
    if (candidates.length<2) return hit;
    const point=this.unproject(this.local(event.clientX,event.clientY),this.transform());
    let least=Infinity, result=hit;
    for (const edge of candidates) {
      const {d}=this.nearestEdgePoint(edge,point);
      if (d<least) { least=d; result=edge; }
    }
    return result;
  }

  clearEdge() {
    if (!this.selectedEdge) return;
    this.selectedEdge.hit.setAttribute("aria-pressed","false");
    this.selectedEdge=null;
    this.edgeTools.hidden=true;
    this.viewport.classList.remove("has-selected-edge");
    this.refreshPorts(); this.scheduleDraw();
    this.emit("edge-select",null);
  }

  selectEdge(from,to,pointer=null) {
    if (!this.editable) return;
    const edge=this.edges.find(e=>e.from===from && e.to===to);
    if (!edge) return;
    this.clearEdge();
    this.selectState(null);
    this.emit("edge-select",{from,to});
    this.selectedEdge=edge;
    this.edgeAnchor=pointer
      ? this.nearestEdgePoint(edge,this.unproject(this.local(pointer.clientX,pointer.clientY),this.transform())).t
      : .5;
    this.edgeTools.style.visibility="hidden";
    edge.hit.setAttribute("aria-pressed","true");
    this.viewport.classList.add("has-selected-edge");
    this.edgeTools.hidden=false;
    this.edgeTools.setAttribute("aria-label","Переход " + from + " → " + to);
    edge.hit.focus({preventScroll:true});
    this.positionEdgeTools(this.transform());
    this.refreshPorts(); this.scheduleDraw();
  }

  editEdge(action) {
    if (!this.editable || !this.selectedEdge) return;
    const {from,to}=this.selectedEdge;
    if (action==="remove") this.emit("remove",{from,to});
    if (action==="retarget") this.beginConnection(from,to);
  }

  // Pin to the point selected on the curve, in graph coordinates. Camera
  // movement only projects that point again; it must not dock in the header.
  positionEdgeTools(frame) {
    if (!this.selectedEdge?.curve) return;
    const edge=this.selectedEdge, bar=this.edgeTools;
    const visible=p=>p.x>=0 && p.y>=0 && p.x<=frame.w && p.y<=frame.h;
    let p=this.project(curvePoint(edge.curve,this.edgeAnchor),frame);
    if (!visible(p)) {
      let nearest=Infinity, next=null;
      for (const sample of this.sampleEdge(edge)) {
        const d=Math.abs(sample.t-this.edgeAnchor), candidate=this.project(sample,frame);
        if (d<nearest && visible(candidate)) { nearest=d; next=candidate; }
      }
      if (!next) { bar.style.visibility="hidden"; return; }
      p=next;
    }
    const w=bar.offsetWidth, h=bar.offsetHeight;
    const x=clamp(p.x-w/2,4,Math.max(4,frame.w-w-4));
    bar.style.left=this.viewport.offsetLeft+x+"px";
    bar.style.top=this.viewport.offsetTop+p.y-h-10+"px";
    bar.style.setProperty("--ctl-edge-anchor",clamp(p.x-x,8,w-8)+"px");
    bar.style.visibility="";
  }

  get hasPendingConnection() { return Boolean(this.connection); }

  beginConnection(id,oldTo=null) {
    if (!this.editable || !this.nodeButtons.has(id)) return false;
    if (this.connection?.from === id) return true;
    this.cancelConnection();
    this.clearEdge();
    this.hovered = null;
    this.hoveredEdge?.group.classList.remove("is-hovered");
    this.hoveredEdge = null;
    this.connection = { from: id, oldTo, target: null, end: null };
    this.viewport.dataset.connecting = "true";
    this.viewport.classList.add("is-connecting");
    this.nodeButtons.get(id).classList.add("is-connect-source");
    this.refreshPorts(); this.scheduleDraw();
    this.nodeButtons.get(id).focus({preventScroll: true});
    this.targetConnection(null,null);
    this.emit("connecting", {from: id,oldTo});
    return true;
  }

  clearConnection() {
    const current = this.connection;
    if (!current) return null;
    this.connection = null;
    this.viewport.classList.remove("is-connecting");
    delete this.viewport.dataset.connecting;
    this.nodeButtons.get(current.from)?.classList.remove("is-connect-source");
    this.nodeButtons.get(current.target)?.classList.remove("is-connect-target");
    this.refreshPorts(); this.scheduleDraw();
    return current;
  }

  cancelConnection() {
    if (!this.connection) return false;
    const {from} = this.clearConnection();
    if (this.gesture?.kind === "edge" || this.gesture?.kind === "target") this.stopGesture(false);
    this.emit("cancel", {from});
    return true;
  }

  connectTo(to) {
    if (!this.editable || !this.connection || !this.nodeButtons.has(to)) return false;
    const {from} = this.clearConnection();
    this.emit("connect", {from, to});
    return true;
  }

  targetConnection(id, end) {
    const c = this.connection;
    if (!c) return;
    if (c.target === id && id != null) return;
    if (c.target !== id) {
      this.nodeButtons.get(c.target)?.classList.remove("is-connect-target");
      this.nodeButtons.get(id)?.classList.add("is-connect-target");
      this.emit("target", {id, exists: this.layout.links.get(c.from).to.has(id)});
    }
    c.target = id ?? null;
    c.end = c.target == null ? end : null;
    this.scheduleDraw();
  }

  local(x, y) {
    const box = this.viewport.getBoundingClientRect();
    return { x: x - box.left - this.viewport.clientLeft, y: y - box.top - this.viewport.clientTop };
  }

  targetAt(event) {
    // Use the same magnet for preview and release, even with pointer capture.
    // Drop on a neighbouring caption is intentional; a self-loop requires
    // touching the source itself, not just passing near the + handle.
    if (!this.connection) return null;
    const { clientX:x, clientY:y, pointerType } = event;
    const hit = document.elementFromPoint(x, y);
    const id = this.nodes.contains(hit) ? idAt(hit) : null;
    if (this.nodeButtons.has(id)) return id;
    if (!this.blank(hit)) return null;
    const point = this.local(x,y);
    const margin = pointerType === "touch" ? 22 : 14;
    let nearest = null, best = margin;
    for (const [name,p] of this.screenPoints) {
      if (name === this.connection.from) continue;
      const gap = distance(point,p) - p.radius - (name === this.connection.target ? 5 : 0);
      if (gap <= best) { best = gap; nearest = name; }
    }
    return nearest;
  }

  refreshPorts() {
    // Keyboard focus on the port itself is covered by :focus-visible.
    // Mouse focus on a deselected node must never keep its handle alive.
    for (const [id, port] of this.ports) {
      port.classList.toggle("is-revealed", !this.connection && !this.selectedEdge &&
        (id === this.hovered || id === this.selected));
    }
  }

  menu(id, x, y, trigger, source) {
    if (!this.editable) return;
    this.cancelConnection();
    this.clearEdge();
    this.emit("menu", {id: id ?? null, x, y, trigger, source});
  }

  blank(element) {
    return element === this.viewport || element === this.arrows || element === this.nodes ||
      element === this.message || this.message.contains(element);
  }

  bindGestures() {
    const {viewport, nodes} = this;
    viewport.addEventListener("pointerdown", (e) => this.pointerDown(e));
    viewport.addEventListener("pointermove", (e) => this.pointerMove(e));
    viewport.addEventListener("pointerleave",()=>{
      if (!this.gesture && this.connection) this.targetConnection(null, null);
      this.hoveredEdge?.group.classList.remove("is-hovered");
      this.hoveredEdge=null;
    });
    viewport.addEventListener("pointerup", (e) => this.pointerUp(e));
    const abort = (e) => {
      if (this.gesture?.pointer !== e.pointerId) return;
      this.stopGesture(true); this.cancelConnection();
    };
    viewport.addEventListener("lostpointercapture", abort);
    viewport.addEventListener("pointercancel", abort);
    viewport.addEventListener("dragstart", (e) => { if (idAt(e.target) != null) e.preventDefault(); });
    viewport.addEventListener("contextmenu", (e) => {
      const edge=this.edgeAt(e.target,e);
      if (edge) { e.preventDefault(); this.selectEdge(edge.from,edge.to,e.clientX || e.clientY ? e : null); return; }
      const id = idAt(e.target);
      if (!this.editable || (id == null && !this.blank(e.target))) return;
      e.preventDefault();
      // Some mobile browsers send native contextmenu before pointerup. Arm the
      // same hold, but do not mount an actionable popup under a finger still down.
      if (this.gesture?.touch && (this.gesture.kind === "node" || this.gesture.kind === "pan")) {
        if (!this.gesture.moved) this.gesture.held = true;
        return;
      }
      if (this.lastHold && performance.now() - this.lastHold.time < 850 && this.lastHold.id === id &&
          Math.hypot(e.clientX - this.lastHold.x, e.clientY - this.lastHold.y) < 12) return;
      if (this.gesture) { this.ignoreClick = true; this.stopGesture(true); }
      this.menu(id, e.clientX, e.clientY, this.nodeButtons.get(id) ?? viewport, "pointer");
    });
    viewport.addEventListener("dblclick", (e) => {
      // A quick second tap deselects. On touch, long press opens actions.
      if (this.pointerType === "touch") { e.preventDefault(); return; }
      const id=nodeId(e.target);
      if (this.editable && !this.connection && id!=null && !this.ignoreClick) {
        e.preventDefault(); this.emit("rename",{id,trigger:this.nodeButtons.get(id)}); return;
      }
      if (!this.editable || !this.blank(e.target) || this.ignoreClick) return;
      e.preventDefault(); this.emit("create", {x:e.clientX, y:e.clientY, trigger:viewport});
    });
    // Suppress the native click *only* for the gesture that consumed it. A new
    // pointerdown or a keyboard click is never sacrificed to a timeout.
    viewport.addEventListener("click", (e) => {
      const port = portId(e.target), state = nodeId(e.target);
      let consumed = Boolean(e.detail && this.ignoreClick);
      this.ignoreClick = false;
      const pointer=e.detail ? e : null;
      const edge=this.edgeAt(e.target,pointer);
      if (!consumed && edge) { this.selectEdge(edge.from,edge.to,pointer); consumed=true; }
      if (!consumed && !this.connection && this.blank(e.target)) this.selectState(null);
      if (!consumed && this.connection && state != null) { this.connectTo(state); consumed = true; }
      else if (!consumed && port != null && this.editable) {
        if (this.connection && this.connection.from !== port) this.connectTo(port);
        else this.beginConnection(port);
        consumed = true;
      }
      if (consumed) { e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);
    viewport.addEventListener("keydown", (e) => {
      if (e.isComposing || e.defaultPrevented) return;
      const edge=this.edgeAt(e.target);
      if (this.editable && !this.connection && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (edge && (["Enter"," ","ContextMenu"].includes(e.key) || (e.shiftKey && e.key==="F10"))) {
          e.preventDefault(); this.selectEdge(edge.from,edge.to);
          this.edgeTools.querySelector("button").focus({preventScroll:true}); return;
        }
        if (this.selectedEdge && e.key==="Escape") {
          e.preventDefault(); this.clearEdge(); viewport.focus({preventScroll:true}); return;
        }
        if (this.selectedEdge && (edge===this.selectedEdge || this.edgeTools.contains(e.target)) &&
            (e.key==="Delete" || e.key==="Backspace")) {
          e.preventDefault(); this.editEdge("remove"); return;
        }
      }
      const id = idAt(e.target);
      if (this.editable && (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) &&
          (id != null || this.blank(e.target))) {
        e.preventDefault(); e.stopPropagation();
        const trigger = this.nodeButtons.get(id) ?? viewport, box = trigger.getBoundingClientRect();
        this.menu(id, box.left + box.width/2, box.top + box.height/2, trigger, "keyboard"); return;
      }
      if (!this.connection || (id == null && e.target !== viewport)) return;
      const ids = [...this.nodeButtons.keys()];
      const index = Math.max(0, ids.indexOf(id ?? this.connection.from));
      const next = {ArrowLeft:(index-1+ids.length)%ids.length, ArrowUp:(index-1+ids.length)%ids.length,
        ArrowRight:(index+1)%ids.length, ArrowDown:(index+1)%ids.length, Home:0, End:ids.length-1}[e.key];
      if (next != null) {
        e.preventDefault(); e.stopPropagation(); this.nodeButtons.get(ids[next]).focus({preventScroll:true});
        this.targetConnection(ids[next], null);
      } else if ((e.key === "Enter" || e.key === " ") && id != null) {
        e.preventDefault(); e.stopPropagation(); this.connectTo(id);
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (this.hovered != null) { this.hovered = null; this.refreshPorts(); }
      if (!this.gesture && !this.connection) return;
      e.preventDefault(); e.stopImmediatePropagation();
      const id = this.connection?.from ?? this.gesture?.state;
      if (this.gesture) this.ignoreClick = true;
      this.stopGesture(true);
      if (this.cancelConnection()) this.selectState(null);
      this.nodeButtons.get(id)?.focus({preventScroll:true});
    }, true);
    document.addEventListener("click", (e) => {
      // Chrome can send the compatibility click to a *different* element (a
      // popup command) after the touch was released. Never eat the next tap:
      // each genuine pointerdown clears this token before its own click.
      const hold = this.lastHold;
      if (!hold || !hold.blockClick || !e.detail) return;
      const sameTouch = e.pointerId === hold.pointer || e.pointerType === "touch" ||
        e.sourceCapabilities?.firesTouchEvents || Math.hypot(e.clientX-hold.x,e.clientY-hold.y)<24;
      if (sameTouch) { hold.blockClick = false; e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);
    document.addEventListener("pointerdown", (e) => {
      this.lastHold = null;
      this.ignoreClick = false;
      if (this.selectedEdge && !this.edgeTools.contains(e.target) && !this.tools.contains(e.target) &&
          !this.edgeAt(e.target)) this.clearEdge();
      if (this.connection && !viewport.contains(e.target) && !this.tools.contains(e.target)) this.cancelConnection();
    }, true);
    // Releasing pointer capture or redrawing underneath a stationary mouse
    // synthesizes pointerover. Only actual movement may reveal a fresh port.
    nodes.addEventListener("pointermove", (e) => {
      if (e.pointerType === "touch" || this.gesture || this.connection || this.selectedEdge) return;
      const id = idAt(e.target);
      if (this.hovered !== id) { this.hovered = id; this.refreshPorts(); }
    });
    nodes.addEventListener("pointerout", (e) => {
      if (this.hovered != null && idAt(e.relatedTarget) !== this.hovered) {
        this.hovered = null; this.refreshPorts();
      }
    });
    nodes.addEventListener("focusin", (e) => {
      const id = idAt(e.target), point = this.screenPoints.get(id);
      this.refreshPorts();
      if (!point) return;
      const {clientWidth:w, clientHeight:h} = viewport;
      if (!this.gesture && e.target.matches(":focus-visible") &&
          (point.x < 28 || point.x > w-28 || point.y < 28 || point.y > h-28)) {
        this.offset.x += w/2 - point.x; this.offset.y += h/2 - point.y; this.scheduleDraw();
      }
      if (this.connection && e.target.matches("[data-state]")) this.targetConnection(id, null);
    });
    nodes.addEventListener("focusout", () => queueMicrotask(() => this.refreshPorts()));
  }

  pointerDown(e) {
    if (e.button !== 0 || e.isPrimary === false || this.gesture) return;
    this.pointerType = e.pointerType;
    const edge=this.edgeAt(e.target,e);
    if (edge) {
      e.preventDefault();
      this.ignoreClick=false;
      this.gesture={kind:"arrow",pointer:e.pointerId,capture:e.target,edge,x:e.clientX,y:e.clientY,moved:false,wasLocked:this.viewLocked};
      e.target.setPointerCapture(e.pointerId);
      return;
    }
    const id = nodeId(e.target), port = portId(e.target), blank = this.blank(e.target);
    if (id == null && port == null && !blank) return;
    this.ignoreClick = false;
    let kind, state = id ?? port;
    if (port != null && this.editable) {
      if (this.connection) {
        // A second handle is a perfectly usable target; the first can make a loop.
        kind = "target";
      } else {
        this.beginConnection(port); kind = "edge";
      }
    } else if (this.connection && (id != null || blank)) kind = "target";
    else if (id != null && this.editable) kind = "node";
    else if (blank && (this.model || this.editable)) kind = "pan";
    else return;
    const capture = this.nodeButtons.get(id) ?? this.ports.get(port) ?? this.viewport;
    const g = this.gesture = {kind, pointer:e.pointerId, touch:e.pointerType === "touch", state, capture, x:e.clientX, y:e.clientY,
      initial:{...this.offset}, point:this.positions.get(state), wasLocked:this.viewLocked, moved:false};
    if (kind === "edge") e.preventDefault();
    try { capture.setPointerCapture(e.pointerId); } catch { /* detached between renders */ }
    if (this.editable && e.pointerType === "touch" && (kind === "node" || kind === "pan")) {
      g.timer = setTimeout(() => {
        if (this.gesture !== g || g.moved) return;
        g.held = true;
      }, 540);
    }
  }

  pointerMove(e) {
    const g = this.gesture;
    if (!g) {
      if (e.pointerType!=="touch") {
        const hovered=this.edgeAt(e.target,e);
        if (hovered!==this.hoveredEdge) {
          this.hoveredEdge?.group.classList.remove("is-hovered");
          hovered?.group.classList.add("is-hovered");
          this.hoveredEdge=hovered;
        }
      }
      if (this.connection && e.isPrimary !== false) this.targetConnection(this.targetAt(e), this.local(e.clientX,e.clientY));
      return;
    }
    if (g.pointer !== e.pointerId) return;
    const dx = e.clientX-g.x, dy = e.clientY-g.y;
    if (g.held) {
      if (Math.hypot(dx,dy) < 16) return;
      g.held = false;
    }
    if (!g.moved && Math.hypot(dx,dy) < (e.pointerType === "touch" ? 7 : 4)) return;
    g.moved = true; clearTimeout(g.timer);
    if (g.kind==="arrow") {
      this.beginConnection(g.edge.from,g.edge.to);
      g.kind="edge";
    }
    if (g.kind === "node" && g.point) {
      const frame = this.transform();
      this.viewLocked = true;
      const start = this.toScreen(g.point,frame), radius = this.screenPoints.get(g.state)?.radius ?? 14;
      const pad=Math.min(radius+2,frame.w/2,frame.h/2);
      const end = {x:clamp(start.x+dx,pad,frame.w-pad), y:clamp(start.y+dy,pad,frame.h-pad)};
      // A drop must not bury an entire vertex (and its incident links) inside another.
      const collides=[...this.screenPoints].some(([id,p])=>id!==g.state && distance(p,end)<radius+p.radius+12);
      if (!collides) this.positions.set(g.state, this.toWorld(end,frame));
      this.geometryKey=null;
      this.viewport.classList.add("is-moving-node"); this.scheduleDraw();
    } else if (g.kind === "pan" && this.model) {
      this.offset = {x:g.initial.x+dx, y:g.initial.y+dy}; this.viewLocked = true;
      this.viewport.classList.add("is-dragging"); this.scheduleDraw();
    } else if (g.kind === "edge" || g.kind === "target") {
      this.targetConnection(this.targetAt(e),this.local(e.clientX,e.clientY));
    }
  }

  pointerUp(e) {
    const g = this.gesture;
    if (!g || g.pointer !== e.pointerId) return;
    if (!g.moved && Math.hypot(e.clientX-g.x, e.clientY-g.y) >= (e.pointerType === "touch" ? 7 : 4)) this.pointerMove(e);
    const hit = this.targetAt(e);
    this.stopGesture(false);
    if (g.held) {
      this.ignoreClick = true;
      this.lastHold = {time:performance.now(), pointer:g.pointer, id:g.state, x:e.clientX, y:e.clientY, blockClick:true};
      this.menu(g.state,e.clientX,e.clientY,this.nodeButtons.get(g.state) ?? this.viewport,"pointer");
      return;
    }
    if (g.kind==="arrow") {
      this.ignoreClick=true;
      this.selectEdge(g.edge.from,g.edge.to,e);
      return;
    }
    if (g.kind === "edge" || g.kind === "target") {
      this.ignoreClick = true;
      if (g.kind === "edge" && !g.moved) return; // tap: pick the destination next
      if (hit != null) this.connectTo(hit);
      else {
        const c=this.connection;
        const empty=this.blank(document.elementFromPoint(e.clientX,e.clientY));
        this.cancelConnection();
        if (c && c.oldTo==null && g.kind==="edge" && g.moved && empty) {
          this.emit("create",{id:c.from,x:e.clientX,y:e.clientY,trigger:this.nodeButtons.get(c.from)});
        }
      }
    } else if (g.moved) this.ignoreClick = true;
  }

  stopGesture(rollback) {
    const g = this.gesture;
    if (!g) return;
    this.gesture = null; clearTimeout(g.timer);
    if (rollback && g.moved) {
      if (g.kind === "node" && g.point) {
        this.positions.set(g.state,g.point);
        this.geometryKey=null;
      }
      if (g.kind === "pan") this.offset = g.initial;
      this.viewLocked = g.wasLocked; this.scheduleDraw();
    }
    try { if (g.capture.hasPointerCapture(g.pointer)) g.capture.releasePointerCapture(g.pointer); } catch { /* gone */ }
    this.viewport.classList.remove("is-moving-node","is-dragging");
  }
  setModel(model, emptyMessage) {
    const active = document.activeElement;
    const restore = this.nodes.contains(active) ? {id:idAt(active), port:portId(active) != null} : null;
    this.stopGesture(true); this.cancelConnection();
    this.clearEdge();
    this.geometryKey=null;
    this.hoveredEdge=null;
    this.edges=(model?.transitions??[]).map(([from,to])=>edgeElement(from,to));
    const links=document.createDocumentFragment();
    for (const edge of this.edges) {
      this.edgeHits.set(edge.hit,edge);
      links.append(edge.group);
    }
    this.preview.group.style.display="none";
    this.arrows.replaceChildren(links,this.preview.group);
    this.message.textContent = emptyMessage ?? "";
    this.message.hidden = Boolean(model); this.tools.hidden = !model;
    this.viewport.classList.toggle("has-model", Boolean(model));
    this.model = model; this.hovered = null;
    this.nodeButtons.clear(); this.ports.clear(); this.verdictMarks.clear(); this.screenPoints.clear();
    // This is a redraw, not a click. renderGraph restores any retained id.
    this.nodes.replaceChildren(); this.selected = null;
    this.captionMode = Boolean(model?.states.some(({id}) => Array.from(id).length > 5));
    this.layout = model ? positionStates(model,this.viewport,this.captionMode) : null;
    this.viewport.classList.toggle("has-captions",this.captionMode);
    if (!model) { this.scheduleDraw(); return; }

    const old = this.positions;
    this.previousCamera = this.bounds ? {bounds:{...this.bounds}, zoom:this.zoom, offset:{...this.offset},
      viewLocked:this.viewLocked, cameraCaptions:this.cameraCaptions} : null;
    const shared = model.states.some(({id}) => old.has(id));
    const hasPlanned = model.states.some(({id}) => this.pendingPositions.has(id));
    const topologyChanged = model.states.length !== old.size || model.states.some(({id}) => !old.has(id));
    const points = this.layout.points;
    if (shared || hasPlanned) {
      // Preserve placements for the intersection, then find room for newly
      // drawn states without moving the neighbours already on screen.
      const fixed = new Map();
      for (const {id} of model.states) {
        const point = this.pendingPositions.get(id) ?? old.get(id);
        if (point) fixed.set(id,{...point});
      }
      const occupied = [...fixed.values()];
      for (const {id} of model.states) {
        if (fixed.has(id)) points.set(id,fixed.get(id));
        else {
          const point = freePlace(points.get(id),occupied);
          points.set(id,point); occupied.push(point);
        }
      }
    }
    this.previousPositions = old; this.positions = points;
    for (const {id} of model.states) this.pendingPositions.delete(id);
    if ((!shared && !hasPlanned) || !this.bounds || (topologyChanged && !this.viewLocked && !hasPlanned)) {
      this.cameraCaptions = this.captionMode; this.bounds = boundsOf(points); this.zoom=1; this.offset={x:0,y:0}; this.viewLocked=false;
    }

    const fragment = document.createDocumentFragment();
    for (const state of model.states) {
      const button = document.createElement("button");
      button.type="button"; button.className="ctl-node"; button.dataset.state=state.id;
      button.classList.toggle("is-initial",state.initial);
      button.setAttribute("aria-pressed","false");
      if (this.editable) button.setAttribute("aria-haspopup","dialog");
      button.title=state.id;
      const mark=document.createElement("span"); mark.setAttribute("aria-hidden","true"); mark.hidden=true;
      this.verdictMarks.set(state.id,mark);
      const caption=document.createElement("span");
      if (this.captionMode) {
        mark.className="ctl-node-name ctl-node-status";
        caption.className="ctl-node-caption"; caption.textContent=state.id.replaceAll("_"," ").trim() || state.id;
        button.append(mark,caption);
      } else {
        const name=document.createElement("span"); name.className="ctl-node-name"; name.textContent=state.id;
        mark.className="ctl-node-verdict-inline"; caption.className="ctl-node-labels";
        caption.textContent=state.labels.join(", "); caption.hidden=!state.labels.length;
        button.append(name,caption,mark);
      }
      button.addEventListener("click", () => this.selectState(this.selected===state.id ? null : state.id));
      const port=makePort(state.id); port.hidden=!this.editable;
      this.nodeButtons.set(state.id,button); this.ports.set(state.id,port); fragment.append(button,port);
    }
    this.nodes.append(fragment); this.showSatisfaction(null);
    if (restore) (restore.port && this.editable ? this.ports : this.nodeButtons).get(restore.id)?.focus({preventScroll:true});
    this.refreshPorts(); this.scheduleDraw();
  }

  selectState(id, notify = true) {
    this.clearEdge();
    if (id == null) {
      this.hovered = null;
      this.refreshPorts();
    }
    if (id===this.selected || (id!=null && !this.nodeButtons.has(id))) return;
    this.nodeButtons.get(this.selected)?.setAttribute("aria-pressed","false");
    this.selected=id ?? null; this.nodeButtons.get(this.selected)?.setAttribute("aria-pressed","true");
    this.refreshPorts();
    if (notify) this.onSelect(this.model?.states.find((state)=>state.id===this.selected) ?? null);
    this.scheduleDraw();
  }

  // Clear/replacing the entire document is different from editing the same state set.
  resetLayout() {
    this.stopGesture(true); this.cancelConnection();
    this.positions = new Map(); this.previousPositions = null; this.pendingPositions.clear();
    this.logicalSize=null;
    this.previousCamera = null; this.cameraCaptions = false; this.bounds = null; this.zoom=1; this.offset={x:0,y:0}; this.viewLocked=false;
  }

  renamePosition(before, after) {
    if (!before || !after || before === after) return;
    const p = this.positions.get(before) ?? this.previousPositions?.get(before) ?? this.pendingPositions.get(before);
    if (!p) return;
    if (this.positions.has(after)) {
      if (!this.positions.has(before) && this.previousPositions?.has(before) && this.previousCamera) Object.assign(this,this.previousCamera);
      this.positions.set(after,{...p}); this.geometryKey=null;
    } else this.pendingPositions.set(after,{...p});
    this.scheduleDraw();
  }

  // A drop just outside the target magnet may still be too close for a
  // second disk and caption. Keep the requested point when it fits; only
  // the new state may move, never the source or its existing neighbours.
  freeDrop(id,requested,frame) {
    const scale=clamp(frame.scene.fit*1.84,.5,1)*frame.scale;
    const footprint=name=>{
      const node=this.nodeButtons.get(name);
      const label=node?.querySelector(".ctl-node-caption,.ctl-node-labels:not([hidden])");
      const r=((node?.offsetWidth || 52)/2+4)*scale;
      return {r,half:Math.max(r,(label?.offsetWidth || 0)*scale/2),
        extra:label ? (label.offsetHeight+7)*scale : 0};
    };
    const size=footprint(id);
    const occupied=[];
    for (const [name,world] of this.positions) {
      if (name!==id) occupied.push({...this.toScreen(world,frame),...footprint(name)});
    }
    const padX=Math.min(size.half+3,frame.w/2), padY=Math.min(size.r+size.extra+3,frame.h/2);
    const origin={x:clamp(requested.x,padX,frame.w-padX),y:clamp(requested.y,padY,frame.h-padY)};
    const faces=(y,other)=>y<frame.oy-frame.scale ? other<y : other>y;
    const free=p=>p.x>=padX && p.x<=frame.w-padX && p.y>=padY && p.y<=frame.h-padY && occupied.every(q=>{
      if (Math.abs(p.x-q.x)>size.half+q.half+7*scale) return true;
      const gap=Math.abs(q.y-p.y)-size.r-q.r;
      const labels=(faces(p.y,q.y) ? size.extra : 0)+(faces(q.y,p.y) ? q.extra : 0);
      return gap>=Math.max(14*scale,labels+5*scale);
    });
    if (!occupied.length || free(origin)) return origin;
    const step=Math.max(8,size.r/3);
    // Prefer continuing a short drag in its original direction.
    const nearest=occupied.reduce((a,b)=>distance(a,origin)<distance(b,origin) ? a : b);
    const reach=distance(nearest,origin);
    for (let d=step;d<=size.half*2;d+=step) {
      const p=radialPoint(nearest,origin,reach+d);
      if (free(p)) return p;
    }
    const limit=Math.hypot(frame.w,frame.h);
    for (let d=step;d<limit;d+=step) {
      for (let i=0;i<16;i++) {
        const a=i*Math.PI/8, p={x:origin.x+d*Math.cos(a),y:origin.y+d*Math.sin(a)};
        if (free(p)) return p;
      }
    }
    // A fully occupied viewport: use the non-overlapping model placement.
    return this.positions.has(id) ? this.toScreen(this.positions.get(id),frame) : origin;
  }

  placeState(id, clientX, clientY) {
    if (!id || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return false;
    // A blank canvas has a perfectly valid world origin, so the very first vertex
    // stays where the user clicked instead of snapping to the panel's centre.
    if (this.positions.has(id) && this.previousPositions?.size && !this.previousPositions.has(id) && this.previousCamera)
      Object.assign(this,this.previousCamera);
    if (!this.bounds) this.bounds = boundsOf(new Map());
    const frame = this.transform();
    if (!frame.w || !frame.h) return false;
    const local=this.local(clientX,clientY);
    const world=this.toWorld(this.freeDrop(id,local,frame),frame);
    if (this.positions.has(id)) this.positions.set(id,world);
    else this.pendingPositions.set(id,world);
    this.geometryKey=null;
    this.viewLocked=true; this.scheduleDraw(); return true;
  }

  autoArrange() {
    if (!this.model) return;
    const points=autoLayout(this.model,{width:this.viewport.clientWidth,
      height:this.viewport.clientHeight,captionMode:this.captionMode});
    if (!this.arrange(points)) this.emit("feedback","Не удалось расставить вершины. Текущие позиции сохранены.");
  }

  arrange(points) {
    if (!this.model || !(points instanceof Map)) return false;
    for (const {id} of this.model.states) {
      const p=points.get(id);
      if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y)) return false;
    }
    this.stopGesture(true); this.cancelConnection();
    this.positions=new Map(points);
    this.geometryKey=null;
    this.fit();
    return true;
  }

  fit() {
    this.logicalSize=null;
    this.cameraCaptions=this.captionMode; this.bounds=boundsOf(this.positions); this.zoom=1; this.offset={x:0,y:0}; this.viewLocked=false;
    this.scheduleDraw();
  }

  transform() {
    const {clientWidth:w,clientHeight:h}=this.viewport;
    const b=this.bounds ?? {left:0,top:0,width:0,height:0};
    // Keep a stable scene through small resizes (scrollbars, splitter drag,
    // mobile browser chrome). Refit when the usable area really changes.
    const size=this.logicalSize;
    if (!size || !size.w || !size.h || Math.abs(w-size.w)>size.w*.10 || Math.abs(h-size.h)>size.h*.10) {
      this.logicalSize={w,h};
    }
    const {w:width,h:height}=this.logicalSize;
    const captionCamera=this.cameraCaptions ?? this.captionMode;
    const fx=Math.max(.001,Math.min(1.22,(width-(this.captionMode?Math.min(width/3,142):Math.min(width*.26,116)))/(b.width||1)));
    const fy=Math.max(.001,Math.min(1.22,(height-Math.min(height*.56,captionCamera?166:128))/(b.height||1)));
    const fit=Math.min(fx,fy);
    const scene={w:width,h:height,fx,fit,sx:captionCamera?fx:fit,sy:captionCamera?fy:fit,
      cx:b.left+b.width/2,cy:b.top+b.height/2,ox:width/2,oy:(height-(captionCamera?8:0))/2};
    const scale=this.zoom*Math.min(w/(width||1),h/(height||1));
    const ox=w/2+this.offset.x, oy=(h-(captionCamera?8:0))/2+this.offset.y;
    return {w,h,scene,scale,tx:ox-scene.ox*scale,ty:oy-scene.oy*scale,
      sx:scene.sx*scale,sy:scene.sy*scale,cx:scene.cx,cy:scene.cy,ox,oy};
  }

  project(p,t) { return {x:p.x*t.scale+t.tx,y:p.y*t.scale+t.ty}; }
  unproject(p,t) { return {x:(p.x-t.tx)/t.scale,y:(p.y-t.ty)/t.scale}; }
  toScreen(p,t) { return {x:t.ox+(p.x-t.cx)*t.sx,y:t.oy+(p.y-t.cy)*t.sy}; }
  toWorld(p,t) { return {x:(p.x-t.ox)/t.sx+t.cx,y:(p.y-t.oy)/t.sy+t.cy}; }
  showSatisfaction(check) {
    if (!this.model) return;
    // A draft, an input error, or an incomplete response has no truth value.
    const satisfying = !check?.error && typeof check?.holds === "boolean" && Array.isArray(check.satisfying)
      ? new Set(check.satisfying) : null;
    for (const state of this.model.states) {
      const button = this.nodeButtons.get(state.id);
      const status = satisfying ? satisfying.has(state.id) : null;
      button.classList.toggle("is-true", status === true);
      button.classList.toggle("is-false", status === false);
      const mark = this.verdictMarks.get(state.id);
      mark.hidden = status === null;
      mark.textContent = status === null ? "" : status ? "✓" : "×";

      const description = [state.id];
      if (state.initial) description.push("начальное состояние");
      if (status !== null) description.push(status ? "формула истинна" : "формула ложна");
      if (state.labels.length) description.push("пометки " + state.labels.join(", "));
      button.setAttribute("aria-label", description.join(", "));
    }
  }

  scheduleDraw() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  planRoutes(edges,points,scene) {
    const routes=new RoutingMap(scene.w,scene.h,points);
    // Straight lanes get first choice. A self-loop can rotate into any
    // remaining sector and should never force a whole connecting arc astray.
    const sorted=edges.map(({from,to})=>{
      const a=points.get(from), b=points.get(to);
      return {a,b,length:a===b ? Infinity : distance(a,b)};
    }).sort((u,v)=>u.length-v.length || u.a.x-v.a.x || u.a.y-v.a.y || u.b.x-v.b.x || u.b.y-v.b.y);
    const targets=new Map();
    for (const {a,b} of sorted) {
      if (!targets.has(a)) targets.set(a,new Set());
      targets.get(a).add(b);
    }
    for (const {a,b} of sorted) {
      const curve=routes.route(a,b,targets.get(b)?.has(a));
      routes.reserve(a,b,curve);
    }
    return routes;
  }

  routePreview(from,to,oldTo,points,scene) {
    // Predict the snapped path using the same reservations as a real drop.
    // The full pass runs only on entering a different target.
    const p=this.snapped;
    if (p && p.map===this.routing && p.from===from && p.to===to && p.oldTo===oldTo) return p.curve;
    const edges=this.edges.filter(e=>e.from!==from || e.to!==oldTo);
    edges.push({from,to});
    const routes=this.planRoutes(edges,points,scene);
    const curve=routes.outgoing.get(points.get(from)).get(points.get(to));
    this.snapped={map:this.routing,from,to,oldTo,curve};
    return curve;
  }

  draw() {
    const frame=this.transform(), {scene,scale,tx,ty}=frame;
    this.screenPoints.clear();
    if (!this.layout || !frame.w || !frame.h) return;

    // Apply one camera to both layers. The route planner, captions and
    // attachment ports never see the camera's pan, zoom or page scroll.
    const matrix="matrix("+[scale,0,0,scale,tx,ty].join(",")+")";
    this.arrows.style.transform=this.nodes.style.transform=matrix;
    const nodeScale=clamp(scene.fit*1.84,.5,1);
    const captionWidth=this.captionMode ? clamp(scene.fx*COLUMN_GAP-12,54,Math.min(scene.w/3-6,134)) : 95;
    this.viewport.style.setProperty("--ctl-caption-width",captionWidth+"px");
    const radius=(parseFloat(getComputedStyle(this.viewport).getPropertyValue("--ctl-node-size")) || 52)/2;
    const points=this.graphPoints;
    const key=[scene.w,scene.h,scene.sx,scene.sy,scene.cx,scene.cy,scene.oy,radius,captionWidth].join("/");
    if (key!==this.geometryKey) {
      this.geometryKey=key;
      points.clear();
      for (const state of this.model.states) {
        const world=this.positions.get(state.id); if (!world) continue;
        const p=this.toScreen(world,scene);
        p.radius=radius*nodeScale;
        points.set(state.id,p);
        const n=this.nodeButtons.get(state.id);
        n.style.left=p.x+"px"; n.style.top=p.y+"px"; n.style.scale=nodeScale;
      }
      for (const [id,p] of points) {
        const label=this.nodeButtons.get(id).querySelector(".ctl-node-caption,.ctl-node-labels:not([hidden])");
        if (!label) continue;
        const above=captionAbove(p,scene);
        label.style.top=above ? "auto" : "";
        label.style.bottom=above ? "calc(100% + 7px)" : "";
      }
      const box=this.viewport.getBoundingClientRect();
      for (const [id,p] of points) {
        const caption=this.nodeButtons.get(id).querySelector(".ctl-node-caption,.ctl-node-labels:not([hidden])");
        if (caption) {
          const r=caption.getBoundingClientRect();
          p.caption={x:(r.left-box.left-tx)/scale,y:(r.top-box.top-ty)/scale,width:r.width/scale,height:r.height/scale};
        }
      }
      this.snapped=null;
      this.routing=this.planRoutes(this.edges,points,scene);
      for (const edge of this.edges) {
        const a=points.get(edge.from), b=points.get(edge.to);
        setCurve(edge,this.routing.outgoing.get(a).get(b));
      }
      this.portScale=null;
    }
    if (this.editable && !this.portScale) this.positionPorts(scene);
    for (const [id,p] of points) {
      this.screenPoints.set(id,{...this.project(p,frame),radius:p.radius*scale});
      // Keep the grab target at its original physical size and on the same
      // side of the vertex, even at maximum zoom.
      if (this.editable && p.port && this.portScale!==scale) {
        const reach=p.radius+(distance(p,p.port)-p.radius)/scale;
        p.grip=radialPoint(p,p.port,reach);
        const port=this.ports.get(id);
        port.style.left=p.grip.x+"px"; port.style.top=p.grip.y+"px";
        port.style.scale=1/scale;
      }
    }
    this.portScale=this.editable ? scale : null;
    for (const edge of this.edges) {
      edge.group.classList.toggle("is-outgoing",!this.selectedEdge && edge.from===this.selected);
      edge.group.classList.toggle("is-selected",edge===this.selectedEdge);
      edge.group.classList.toggle("is-replaced",edge.from===this.connection?.from && edge.to===this.connection?.oldTo);
    }
    this.positionEdgeTools(frame);
    const c=this.connection;
    this.preview.group.style.display="none";
    if (c && (c.end || c.target!=null)) {
      const a=points.get(c.from), target=points.get(c.target);
      let curve;
      if (target) {
        const existing=this.edges.find(e=>e.from===c.from && e.to===c.target);
        curve=existing?.curve ?? this.routePreview(c.from,c.target,c.oldTo,points,scene);
      } else {
        // A fixed grip can be on the wrong side of the source. Grow the
        // live shaft from the rim facing the cursor, never through the disk.
        const end=this.unproject(c.end,frame);
        if (distance(a,end) < a.radius + 3/scale) return;
        const start=radialPoint(a,end,a.radius + 3/scale);
        curve=arrow(start,start,end,end);
      }
      this.preview.group.classList.toggle("is-snapped",Boolean(target));
      setCurve(this.preview,curve);
      this.preview.group.style.display="";
    }
  }

  positionPorts(frame) {
    // Prefer the upper right, but don't cover another state or put the port
    // outside a narrow canvas. Buckets keep this linear for typical layouts.
    const all=this.graphPoints, buckets=new Map(), step=76;
    for (const p of all.values()) {
      const cell=Math.floor(p.x/step)+":"+Math.floor(p.y/step);
      if (!buckets.has(cell)) buckets.set(cell,[]);
      buckets.get(cell).push(p);
    }
    const first=this.ports.values().next().value;
    const r=(first?.offsetWidth || 24)/2;
    const dirs=[-.75,-2.39,-.35,-2.79,0,Math.PI,-Math.PI/2,.35,2.79,-1.2,-1.94]
      .map(angle=>[Math.cos(angle),Math.sin(angle)]);
    for (const [id,p] of all) {
      const d=Math.max(r+6,p.radius+r*.54+1);
      const ix=Math.floor(p.x/step), iy=Math.floor(p.y/step);
      const near=[];
      for (let i=ix-1;i<=ix+1;i++) for (let j=iy-1;j<=iy+1;j++) {
        const others=buckets.get(i+":"+j); if (others) near.push(...others);
      }
      let best=-Infinity, point=null;
      for (const [dx,dy] of dirs) {
        const x=p.x+dx*d, y=p.y+dy*d;
        let clearance=Math.min(x-r,frame.w-r-x,y-r,frame.h-r-y,2);
        for (const q of near) if (q!==p)
          clearance=Math.min(clearance,Math.hypot(x-q.x,y-q.y)-q.radius-r-3);
        // A visible port must not cover an existing arrowhead, especially a loop.
        for (let i=-r+2;i<=r-2;i+=4) for (let j=-r+2;j<=r-2;j+=4) {
          if (i*i+j*j>r*r) continue;
          const cost=this.routing.at(x+i,y+j);
          if (cost && cost<1200) clearance-=Math.min(15,cost);
        }
        if (clearance>best) { best=clearance; point={x,y}; }
        if (clearance>=2) break;
      }
      p.port=point;
    }
  }
}
