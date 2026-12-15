// Runs inside Chrome. Keep the color math independent of FluidDraw's tokens.
export function measure({scope, focus = false}) {
  const root = document.querySelector(scope), rows = [], targetsChecked = [], exemptions = new Set(), issues = new Set();
  if (!root) throw Error("Missing contrast scope " + scope);
  const controls = 'button,input:not([type=hidden]),textarea,select,a[href],summary,[tabindex]:not([tabindex="-1"]),[role=button]';
  const white = [255,255,255,1], clear = [0,0,0,0];
  const colors = new Map(), styles = new Map(), ancestors = new Map();
  const ctx = document.createElement("canvas").getContext("2d", {willReadFrequently:true});
  function rgba(color, opacity = 1) {
    if (!colors.has(color)) {
      ctx.clearRect(0,0,1,1);
      ctx.fillStyle = color;
      ctx.fillRect(0,0,1,1);
      const [r,g,b,a] = ctx.getImageData(0,0,1,1).data;
      colors.set(color,[r,g,b,a/255]);
    }
    const [r,g,b,a] = colors.get(color);
    return [r,g,b,a*opacity];
  }
  function over(f,b) {
    const a = f[3] + b[3]*(1-f[3]);
    return a ? [...[0,1,2].map(i => (f[i]*f[3]+b[i]*b[3]*(1-f[3]))/a),a] : clear;
  }
  function style(el) {
    if (!styles.has(el)) styles.set(el,getComputedStyle(el));
    return styles.get(el);
  }
  function path(el) {
    if (!ancestors.has(el)) ancestors.set(el,el.parentElement ? [...path(el.parentElement),el] : [el]);
    return ancestors.get(el);
  }
  // Flatten each opacity group once, after painting all its children.
  function composite(paints) {
    let stack = [];
    function pop() {
      const {el,pixel} = stack.pop();
      const c = [...pixel];
      c[3] *= Number(style(el).opacity);
      if (!stack.length) return over(c,white);
      const parent = stack.at(-1);
      parent.pixel = over(c,parent.pixel);
    }
    for (const [el,color] of paints) {
      const chain = path(el);
      let i = 0;
      while (i < stack.length && stack[i].el === chain[i]) i++;
      while (stack.length > i) pop();
      for (;i<chain.length;i++) stack.push({el:chain[i],pixel:clear});
      const target = stack.at(-1);
      target.pixel = over(color,target.pixel);
    }
    while (stack.length>1) pop();
    return stack.length ? pop() : white;
  }
  function backdrop(el) {
    return path(el).flatMap(n => {
      const color = rgba(style(n).backgroundColor);
      return color[3] ? [[n,color]] : [];
    });
  }
  function name(el) {
    return (el.getAttribute("aria-label") || el.id || el.getAttribute("class") ||
      el.closest("[data-part-path]")?.getAttribute("data-part-path") || el.localName).slice(0,90);
  }
  function enabled(el) {
    const disabled = el.closest(':disabled,[aria-disabled=true]');
    if (disabled) exemptions.add("Inactive control: "+(disabled.getAttribute("aria-label") || disabled.textContent.trim() || disabled.title || name(disabled)).slice(0,100));
    return !disabled;
  }
  function record(el,kind,color,bg,needed) {
    if (!enabled(el)) return;
    const hex = pixel => "#"+pixel.slice(0,3).map(c=>Math.round(c).toString(16).padStart(2,"0")).join("");
    const fg = hex(composite([...bg,[el,color]])), backing = hex(composite(bg));
    const part = el.closest("#parts>.part"), tile = el.closest(".tile");
    const owner = part ? " (part "+[...part.parentElement.children].indexOf(part)+")" : tile ? " ("+tile.textContent.trim()+")" : "";
    rows.push({item:name(el)+owner,kind,fg,bg:backing,needed});
  }
  function visible(el) {
    return el.checkVisibility({opacityProperty:true,visibilityProperty:true}) && !el.closest("defs,clipPath,pattern,option");
  }
  function onScreen(p) {
    return p.x>=0 && p.y>=0 && p.x<innerWidth && p.y<innerHeight;
  }
  function exposed(el,p) {
    if (!onScreen(p)) return false;
    for (const a of path(el)) {
      if (!/(auto|scroll|hidden|clip)/.test(style(a).overflowY)) continue;
      const r=a.getBoundingClientRect(); if(p.y<r.top || p.y>=r.bottom || p.x<r.left || p.x>=r.right) return false;
    }
    const hit = document.elementFromPoint(p.x,p.y);
    if (!hit) return false;
    const owner = el.ownerSVGElement?.closest("svg") ?? el;
    return el.contains(hit) || hit.contains(el) || owner.contains(hit) || hit.contains(owner);
  }
  function center(box) { return new DOMPoint(box.x+box.width/2,box.y+box.height/2); }
  function textSize(s,scale=1) {
    const px = parseFloat(s.fontSize)*scale;
    return px>=24 || (Number(s.fontWeight)>=700 && px>=18+2/3) ? 3 : 4.5;
  }
  const html = [root,...root.querySelectorAll("*")].filter(el=>el instanceof HTMLElement && visible(el));
  for (const el of html) {
    const s = style(el), bg = backdrop(el);
    for (const node of el.childNodes) {
      if (node.nodeType!==Node.TEXT_NODE || !node.textContent.trim()) continue;
      const range = new Range(); range.selectNodeContents(node);
      if ([...range.getClientRects()].some(box => exposed(el,center(box)))) record(el,"text",rgba(s.color),bg,textSize(s));
    }
    if (!exposed(el,center(el.getBoundingClientRect()))) continue;
    if (el.matches("input:not([type=checkbox],[type=radio],[type=color]),select,textarea")) {
      const placeholder = el.matches(":placeholder-shown");
      const ink = placeholder ? getComputedStyle(el,"::placeholder") : s;
      if (el.value || placeholder || el.matches("select")) record(el,placeholder ? "placeholder" : "value",rgba(ink.color,Number(ink.opacity)),bg,textSize(s));
    }
    for (const pseudo of ["::before","::after"]) {
      if (!el.matches("button,.fluid-choice")) continue;
      const generated = getComputedStyle(el,pseudo);
      if (generated.content.startsWith('"') && generated.content!=='""')
        record(el,"indicator",rgba(generated.color),bg,3);
    }
    if (el.matches(".field,.unit-pair,.color-swatch,.color-chip,.tank-looks button,.text-positions button,input[type=checkbox],input[type=radio]")) {
      if (parseFloat(s.borderLeftWidth)>0 && s.borderLeftStyle!=="none" && rgba(s.borderLeftColor)[3])
        record(el,"control border",rgba(s.borderLeftColor),backdrop(el.parentElement),3);
    }
    if (el.matches("button[aria-pressed=true],button[aria-selected=true],.settings nav button[aria-current]")) {
      const stripe = s.boxShadow.match(/rgba?\\([^)]+\\)/);
      if (stripe) record(el,"selected indicator",rgba(stripe[0]),bg,3);
    }
    if (el.matches(".sw,.warn-dot")) record(el,"state mark",rgba(s.backgroundColor),backdrop(el.parentElement),3);
  }

  for (const svg of [root,...root.querySelectorAll("svg")].filter(el=>el instanceof SVGSVGElement && visible(el))) {
    const layers = [], base = backdrop(svg);
    const paper = style(document.body).getPropertyValue("--paper").trim() || "white";
    const paperColor = rgba(paper).join();
    const isPaper = color => color!=="none" && rgba(color).join()===paperColor;
    function sameGeometry(a,b) {
      if (!(a instanceof SVGGeometryElement) || a.localName!==b?.localName) return false;
      return ["transform","d","points","cx","cy","r","x","y","width","height","rx","ry","x1","x2","y1","y2"]
        .every(attr=>a.getAttribute(attr)===b.getAttribute(attr));
    }
    for (const el of svg.querySelectorAll("path,line,polyline,polygon,rect,circle,ellipse,text,tspan,use")) {
      if (!visible(el) || el.closest("svg")!==svg || el.matches("text:has(tspan)")) continue;
      const s = style(el), box = el.getBoundingClientRect(), matrix = el.getScreenCTM();
      if (!matrix || !matrix.a && !matrix.b) continue;
      if (el.closest("#state-outlines")) {
        exemptions.add("The temporary flash repeats the position already shown by the part shape."); continue;
      }
      if (el.id==="paper" || el.matches('.grid-line,[fill="url(#symbol-grid)"]')) {
        exemptions.add("Grid dots or grid lines are a decorative alignment guide."); continue;
      }
      if (el.matches(".tank-level rect") || Math.abs(s.opacity*s.fillOpacity-0.32)<0.005) {
        exemptions.add("The liquid of a tank is a tint. The line of its surface shows the level and is measured."); continue;
      }
      const text = el.closest("text");
      const mask = el.closest("[mask]");
      const maskedText = mask && document.getElementById(mask.getAttribute("mask").slice(5,-1))?.querySelector("text");
      // MuPDF emits the text keyline followed by its ink clipped to a glyph mask.
      if (text && text.nextElementSibling?.matches("g[mask]")) continue;
      const isText = !!text || !!maskedText;
      const filled = s.fill!=="none" && !el.matches("line") && !s.fill.startsWith("url");
      const stroked = s.stroke!=="none" && parseFloat(s.strokeWidth)>0;
      const points = [];
      if (isText) {
        const glyphs = maskedText ? mask.previousElementSibling : el;
        for (let i=0;i<glyphs.getNumberOfChars();i++) {
          const r=glyphs.getExtentOfChar(i);
          points.push(center(r).matrixTransform(glyphs.getScreenCTM()));
        }
      }
      else if (el instanceof SVGGeometryElement) {
        const length = el.getTotalLength();
        for (const f of [.08,.17,.31,.43,.59,.71,.83,.89,.96]) {
          const at = length*f, p = el.getPointAtLength(at).matrixTransform(matrix);
          const q = el.getPointAtLength(Math.min(length,at+.05)).matrixTransform(matrix);
          const mag = Math.hypot(q.x-p.x,q.y-p.y) || 1;
          p.nx = (q.y-p.y)/mag; p.ny = (p.x-q.x)/mag;
          points.push(p);
        }
      } else points.push(center(box));
      const clip = el.closest("[clip-path]");
      function clipped(p) {
        if (!clip) return false;
        const id = /#([^)"']+)/.exec(clip.getAttribute("clip-path"))?.[1];
        const shape = document.getElementById(id)?.firstElementChild;
        if (!(shape instanceof SVGGeometryElement)) return false;
        const local = shape.transform.baseVal.consolidate();
        const m = local ? clip.getScreenCTM().multiply(local.matrix) : clip.getScreenCTM();
        return !shape.isPointInFill(p.matrixTransform(m.inverse()));
      }
      function under(p,skip) {
        const bg = base.slice();
        for (const layer of layers) {
          const {box:b,pad} = layer;
          if (layer.el===skip || p.x<b.left-pad || p.x>b.right+pad || p.y<b.top-pad || p.y>b.bottom+pad || layer.clipped(p)) continue;
          const local=p.matrixTransform(layer.inverse);
          if (layer.fill && layer.el.isPointInFill(local)) bg.push([layer.el,layer.fill]);
          if (layer.stroke && layer.el.isPointInStroke(local)) bg.push([layer.el,layer.stroke,"edge",layer.pad]);
        }
        return bg;
      }
      // Paper interiors, the backing of a label, and tinted note boxes are surfaces.
      // Their borders and foregrounds are checked against those surfaces.
      const next = el.nextElementSibling, previous = el.previousElementSibling;
      const edge = sameGeometry(el,next) && style(next).stroke!=="none" ? next : el;
      const previousFill = sameGeometry(el,previous) && style(previous).fill!=="none" && style(previous).stroke==="none" ? previous : null;
      // The exported note's rectangle, outline, and text are consecutive paint operations.
      const textBox = (el.matches("rect") || el.matches("path") && /^M[^C]+Z$/.test(el.getAttribute("d"))) &&
        edge.nextElementSibling?.matches("text") && edge.getBoundingClientRect().width===box.width &&
        (() => {
          const r=edge.nextElementSibling.getBoundingClientRect();
          return r.left>=box.left && r.right<=box.right+.5 && r.top>=box.top-1 && r.bottom<=box.bottom+1;
        })();
      const paperInterior = isPaper(s.fill) && (style(edge).stroke!=="none" || !layers.length ||
        next?.matches("g[clip-path],.tank-level") || el.matches(".mark-backing,.revision-badge circle") ||
        el.parentElement?.hasAttribute("data-part-path"));
      const surface = paperInterior || el.matches(".found-mark,.marquee,.target-ring,.fill-panel") || textBox ||
        (stroked && el.matches(".drawing-note rect,.drawing-note ellipse"));
      const backingStroke = isPaper(s.stroke) && (el.matches(".mark-backing") ||
        sameGeometry(el,next) || (filled && !isPaper(s.fill)) || (previousFill && !isPaper(style(previousFill).fill)));
      const solid = filled && el instanceof SVGGeometryElement && box.width>0 && box.height>0;
      const edgeStyle = style(edge);
      const fillKeyline = isPaper(edgeStyle.stroke) && parseFloat(edgeStyle.strokeWidth)>0;
      const ink = solid && !surface && !isText;
      // At a tee, seam or port, foreground strokes join. Sample the outside
      // of their shared edge where it meets the adjacent painted surface.
      function adjoining(p,bg) {
        const top = bg.at(-1);
        if (top?.[2]!=="edge" || isPaper(style(top[0]).stroke)) return [bg];
        const distance = pad + top[3] + .3;
        const sides = [-1,1].map(sign=>under(new DOMPoint(p.x+sign*p.nx*distance,p.y+sign*p.ny*distance),previousFill))
          .filter(layers=>layers.at(-1)?.[2]!=="edge");
        return sides.length ? sides : [bg];
      }
      const pad = parseFloat(s.strokeWidth)*(s.vectorEffect==="non-scaling-stroke" ? 1 : Math.hypot(matrix.a,matrix.b))/2;
      for (const p of points) {
        if (!exposed(el,p) || clipped(p)) continue;
        const bg = under(p,previousFill);
        if (isText) {
          const halo = el.closest("text") ?? el;
          if (maskedText) {
            const keyline = mask.previousElementSibling;
            bg.push([keyline,rgba(style(keyline).fill,Number(style(keyline).fillOpacity))]);
          }
          if (style(halo).paintOrder.startsWith("stroke") && style(halo).stroke!=="none") bg.push([halo,rgba(style(halo).stroke,Number(style(halo).strokeOpacity))]);
          record(el,"drawing text",rgba(s.fill,Number(s.fillOpacity)),bg,textSize(maskedText ? style(mask.previousElementSibling) : s,Math.hypot(matrix.c,matrix.d)));
        } else {
          // A paper-colored keyline isolates a foreground mark at pipe crossings.
          for (const adjacent of adjoining(p,bg)) {
            const top = adjacent.at(-1);
            // Lines that enter a solid mark have a shared silhouette. Only the
            // edge facing the surrounding surface identifies the line here.
            const joined = top?.[0] instanceof SVGGeometryElement &&
              (top[2]==="edge" || top[0].matches(".fill-ink") || sameGeometry(top[0],top[0].nextElementSibling) && style(top[0]).fill===style(top[0].nextElementSibling).stroke || style(top[0]).fill===style(top[0]).stroke) &&
              s.stroke!=="none" && top[1].join()===rgba(s.stroke).join();
            if (stroked && !backingStroke && !joined) record(el,"stroke",rgba(s.stroke,Number(s.strokeOpacity)),adjacent,3);
            const sharedFill = top?.[0] instanceof SVGGeometryElement && top[1].join()===rgba(s.fill).join();
            const boundary = edgeStyle.stroke!=="none" && edgeStyle.stroke!==s.fill && (fillKeyline || sharedFill);
            const mergedFill = sharedFill && (top[2]==="edge" ||
              sameGeometry(el,next) && style(next).stroke===s.fill || top[0].matches(".fill-ink"));
            if (ink && !mergedFill && !(joined && s.stroke===s.fill)) record(el,"fill",rgba(s.fill,Number(s.fillOpacity)),
              boundary ? [...adjacent,[edge,rgba(edgeStyle.stroke,Number(edgeStyle.strokeOpacity))]] : adjacent,3);
          }
        }
      }
      if (!isText && el instanceof SVGGeometryElement) layers.push({el,box,pad,inverse:matrix.inverse(),clipped,
        fill:solid && rgba(s.fill,Number(s.fillOpacity)),stroke:stroked && rgba(s.stroke,Number(s.strokeOpacity))});
    }
  }

  if (focus) {
    const current = document.activeElement;
    const targets = [...root.querySelectorAll(controls)].filter(el=>visible(el) && !el.matches(":disabled") &&
      exposed(el,center(el.getBoundingClientRect())));
    // A label is part of its native control's activation target.
    const boxes = targets.map(el=>{
      const own = el.getBoundingClientRect(), label = el.labels?.[0]?.getBoundingClientRect();
      return label && label.width>=own.width && label.height>=own.height ? label : own;
    });
    for (const [i,el] of targets.entries()) {
      const b = boxes[i], p = center(b);
      if (b.width<24 || b.height<24) {
        const collision = boxes.some((other,j)=>{
          if (i===j || el.contains(targets[j]) || targets[j].contains(el)) return false;
          const q = center(other);
          const distance = Math.hypot(Math.max(other.left-p.x,0,p.x-other.right),Math.max(other.top-p.y,0,p.y-other.bottom));
          return distance<12 || ((other.width<24 || other.height<24) && Math.hypot(p.x-q.x,p.y-q.y)<24);
        });
        if (collision) issues.add("Target spacing: "+name(el));
      }
      targetsChecked.push({item:el.getAttribute("aria-label") || el.labels?.[0]?.textContent.trim() || el.textContent.trim().slice(0,80) || name(el),width:b.width,height:b.height,
        test:b.width>=24 && b.height>=24 ? "size" : "spacing"});
      if (!el.isConnected || !enabled(el)) continue;
      if (el===document.activeElement && !el.matches(":focus-visible")) el.blur();
      el.focus({preventScroll:true,focusVisible:true});
      if (document.activeElement!==el) {issues.add("Cannot focus: "+name(el)); continue;}
      const s = getComputedStyle(el);
      if (s.outlineStyle==="none" || !parseFloat(s.outlineWidth)) issues.add("Missing focus ring: "+name(el));
      else {
        const b=el.getBoundingClientRect(), d=parseFloat(s.outlineOffset)+parseFloat(s.outlineWidth)/2;
        const edges=[];
        for (const f of [.15,.35,.5,.65,.85]) {
          const x=b.left+b.width*f,y=b.top+b.height*f;
          edges.push([x,b.top-d],[x,b.bottom+d],[b.left-d,y],[b.right+d,y]);
        }
        const clips=path(el).slice(0,-1).filter(a=>/(hidden|clip|auto|scroll)/.test(style(a).overflow));
        const visibleRing=edges.some(([x,y])=>onScreen({x,y}) && clips.every(a=>{
          const r=a.getBoundingClientRect();
          return x>=r.left && x<r.right && y>=r.top && y<r.bottom;
        }));
        if (!visibleRing) issues.add("Clipped focus ring: "+name(el));
        record(el,"focus ring",rgba(s.outlineColor),backdrop(d<0 ? el : el.parentElement),3);
      }
    }
    if (current?.isConnected) current.focus({preventScroll:true});
  }
  return {rows,targetsChecked,exemptions:[...exemptions],issues:[...issues]};
}

