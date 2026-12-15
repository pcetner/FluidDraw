// Chrome's screenshots include native form controls, SVG clips, paint layers and
// translucent overlays. Solid probes avoid measuring antialiasing at glyph edges.
export async function renderedPairs(page,scope,{pipes=false,retry=true}={}) {
  const probes = await page.evaluateHandle(({scope,pipes})=>{
    const root=document.querySelector(scope), samples=[], widgets=[], changes=[];
    function exposed(el,p) {
      if (!el.checkVisibility({opacityProperty:true,visibilityProperty:true}) || el.closest("defs,mask,clipPath")) return false;
      for (let a=el;a;a=a.parentElement) {
        if (!/(auto|scroll|hidden|clip)/.test(getComputedStyle(a).overflowY)) continue;
        const r=a.getBoundingClientRect(); if(p.y<r.top+2 || p.y>=r.bottom-2 || p.x<r.left+1 || p.x>=r.right-1) return false;
      }
      const hit=document.elementFromPoint(p.x,p.y), owner=el.ownerSVGElement;
      const control=el.closest("button,label");
      return hit && (el.contains(hit) || owner?.contains(hit) || control?.contains(hit));
    }
    for (const el of root.querySelectorAll("input[type=checkbox],input[type=radio],select.field")) {
      const r=el.getBoundingClientRect(), x=r.x+r.width/2,y=r.y+r.height/2;
      if (el.disabled || !exposed(el,{x,y}) || r.top<0 || r.bottom>=innerHeight) continue;
      widgets.push({item:el.getAttribute("aria-label") || el.labels?.[0]?.textContent.trim() || el.id || el.type,
        select:el.matches("select"),checked:el.checked,x:r.left,y:r.top,w:r.width,h:r.height});
    }
    // Custom highlights paint a text range without changing its layout. Chrome
    // composites them over the actual page, including overlapping siblings.
    const highlights=new Map(), names=[], sheet=document.createElement("style");
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    for (let node; (node=walker.nextNode());) {
      const el=node.parentElement;
      if (!(el instanceof HTMLElement) || !node.textContent.trim() || el.closest("script,style,select,textarea,:disabled,[aria-disabled=true]")) continue;
      const range=new Range(); range.selectNodeContents(node);
      const pos=[];
      for (const r of range.getClientRects()) {
        const y=Math.floor(r.y+r.height/2);
        for(let x=Math.floor(r.x+Math.min(2,r.width/2)); x<r.right; x+=8) if(exposed(el,{x,y})) pos.push([x,y]);
      }
      if (!pos.length) continue;
      const s=getComputedStyle(el), color=s.color;
      if (!highlights.has(color)) highlights.set(color,new Highlight());
      highlights.get(color).add(range);
      const px=parseFloat(s.fontSize);
      samples.push({item:node.textContent.trim().slice(0,70),kind:"rendered text",needed:px>=24 || Number(s.fontWeight)>=700 && px>=56/3 ? 3 : 4.5,pos});
    }
    for(const [color,ranges] of highlights) {
      const key="fluiddraw-contrast-"+names.length;
      CSS.highlights.set(key,ranges);names.push({key,color});
    }
    function witness(color) {
      const rgb=color.match(/[\d.]+/g)?.slice(0,3).map(Number) ?? [0,0,0];
      return rgb[0]+rgb[1]+rgb[2]>380 ? "black" : "white";
    }
    const rules=mode=>names.map(({key,color})=>"::highlight("+key+"){color:transparent;background-color:"+
      (mode==="witness" ? witness(color) : mode==="ink" ? color : "transparent")+"}").join("\n");
    sheet.textContent=rules(false);document.head.append(sheet);
    // At the middle of each isolated palette pipe, probe its ink at full
    // pixel coverage. This preserves the pipe's group opacity and stacking.
    if (pipes) for (const el of root.querySelectorAll("svg .line")) {
      const s=getComputedStyle(el), matrix=el.getScreenCTM();
      const point=el.getPointAtLength(el.getTotalLength()*.25), at=point.matrixTransform(matrix);
      if (!exposed(el,at)) continue;
      const g=document.createElementNS(el.namespaceURI,"g"),fg=document.createElementNS(el.namespaceURI,"circle");
      g.setAttribute("transform",el.getAttribute("transform") || "");
      g.style.opacity=s.opacity;
      fg.setAttribute("cx",point.x);fg.setAttribute("cy",point.y);
      fg.setAttribute("r",3/Math.hypot(matrix.a,matrix.b));
      fg.style.fillOpacity=s.strokeOpacity; fg.style.stroke="none";fg.style.display="none";g.append(fg);
      const before=el.style.visibility;
      el.style.visibility="hidden";el.before(g);
      changes.push({g,el,fg,before,color:s.stroke});
      samples.push({item:el.id || el.dataset.fluid,kind:el.getAttribute("stroke")==="var(--control)" ? "rendered idle pipe" : "rendered pipe",
        needed:3,pos:[[Math.floor(at.x),Math.floor(at.y)]]});
    }
    for (const el of root.querySelectorAll("svg text")) {
      const s=getComputedStyle(el), r=el.getBBox(), matrix=el.getScreenCTM();
      if (!matrix || !r.width || !r.height || s.fill==="none" || el.closest("mask,defs") || el.nextElementSibling?.matches("g[mask]")) continue;
      const pos=[];
      for (let i=0;i<el.getNumberOfChars();i++) {
        const b=el.getExtentOfChar(i);
        const p=new DOMPoint(b.x+b.width/2,b.y+b.height/2).matrixTransform(matrix);
        if (exposed(el,p)) pos.push([Math.floor(p.x),Math.floor(p.y)]);
      }
      if (!pos.length) continue;
      const g=document.createElementNS(el.namespaceURI,"g");
      g.setAttribute("transform",el.getAttribute("transform") || "");
      g.style.opacity=s.opacity;
      function patch(color,opacity) {
        const node=document.createElementNS(el.namespaceURI,"rect");
        for (const [key,value] of Object.entries({x:r.x-1,y:r.y-1,width:r.width+2,height:r.height+2})) node.setAttribute(key,value);
        node.style.setProperty("stroke","none","important"); node.style.setProperty("fill",color,"important");
        node.style.fillOpacity=opacity; g.append(node); return node;
      }
      if (s.paintOrder.startsWith("stroke") && s.stroke!=="none") patch(s.stroke,s.strokeOpacity);
      const fg=patch(s.fill,s.fillOpacity); fg.style.display="none";
      const before=el.style.visibility;
      el.style.visibility="hidden"; el.before(g);
      changes.push({g,el,fg,before,color:s.fill});
      const px=parseFloat(s.fontSize)*Math.hypot(matrix.c,matrix.d);
      samples.push({item:el.textContent.slice(0,70),kind:"rendered text",needed:px>=24 || Number(s.fontWeight)>=700 && px>=56/3 ? 3 : 4.5,pos});
    }
    return {samples,widgets,valid(){return changes.every(c=>c.g.isConnected && c.el.isConnected);},show(mode){
        sheet.textContent=rules(mode);
        for(const c of changes) {
          c.fg.style.display="";
          c.fg.style.setProperty("fill",mode==="witness" ? witness(c.color) : c.color,"important");
        }
      },
      restore(){sheet.remove();for (const {key} of names) CSS.highlights.delete(key);for(const c of changes){c.el.style.visibility=c.before;c.g.remove();}}};
  },{scope,pipes});
  try {
    const counts=await probes.evaluate(o=>[o.samples.length,o.widgets.length]);
    if (!counts.some(Boolean)) return [];
    const shot=async()=>(await page.screenshot({scale:"css",caret:"hide"})).toString("base64");
    const behind=await shot();
    let front,marker;
    if (counts[0]) {
      await probes.evaluate(o=>o.show("ink"));front=await shot();
      await probes.evaluate(o=>o.show("witness"));marker=await shot();
    }
    if (!await probes.evaluate(o=>o.valid())) {
      if (!retry) throw Error("Drawing changed during the pixel measurement of "+scope);
      await probes.evaluate(o=>o.restore());
      return await renderedPairs(page,scope,{pipes,retry:false});
    }
    return await probes.evaluate(async (o,{behind,front,marker})=>{
      async function pixels(data) {
        const img=new Image(); img.src="data:image/png;base64,"+data; await img.decode();
        const c=document.createElement("canvas"); c.width=img.width;c.height=img.height;
        const ctx=c.getContext("2d");ctx.drawImage(img,0,0);
        const {data:raw}=ctx.getImageData(0,0,c.width,c.height);
        return (x,y)=>{
          const i=4*(Math.max(0,Math.min(c.height-1,Math.floor(y)))*c.width+Math.max(0,Math.min(c.width-1,Math.floor(x))));
          return "#"+[raw[i],raw[i+1],raw[i+2]].map(c=>c.toString(16).padStart(2,"0")).join("");
        };
      }
      const bg=await pixels(behind), ink=front && await pixels(front), rows=[];
      const witness=marker && await pixels(marker);
      for (const {item,kind,needed,pos} of o.samples) for (const [x,y] of pos) {
        const f=ink(x,y), b=bg(x,y);
        // A scrolled or occluded glyph cannot change this pixel even when
        // painted in the witness color. A visible white-on-white glyph can.
        if (f!==b || witness(x,y)!==b) rows.push({item,kind,needed,fg:f,bg:b});
      }
      const common = values=>{
        const counts=new Map();
        for (const v of values) counts.set(v,(counts.get(v) || 0)+1);
        return [...counts.keys()].sort((a,b)=>counts.get(b)-counts.get(a));
      };
      for (const w of o.widgets) {
        const at=(dx,dy)=>bg(w.x+dx,w.y+dy);
        const pair=(kind,fg,bg)=>rows.push({item:w.item,kind,fg,bg,needed:3});
        if (w.select) {
          const samples=[];
          for(let x=w.w-20;x<w.w-7;x++)for(let y=10;y<20;y++)samples.push(at(x,y));
          const [surface,arrow]=common(samples);
          pair("rendered select arrow",arrow ?? surface,surface);
        } else {
          const edge=[],outside=[],inside=[];
          for (let y=3;y<w.h-3;y++) {
            edge.push(at(.5,y),at(w.w-1,y)); outside.push(at(-2,y),at(w.w+1,y));
            for (let x=3;x<w.w-3;x++)inside.push(at(x,y));
          }
          const [surround]=common(outside);
          pair("native control edge",common(edge)[0],surround);
          if(w.checked) {
            const [fill,mark]=common(inside);
            pair("native check mark",mark ?? fill,fill);
          }
        }
      }
      return rows;
    },{behind,front,marker});
  } finally {await probes.evaluate(o=>o.restore()); await probes.dispose();}
}

// Remove all hue and lightness differences between the state colors before
// comparing the actual symbol pixels. Distinct red and green alone cannot pass.
export async function monochrome(groups) {
  return Promise.all(groups.map(async group=>{
    const svg=document.createElementNS(group.namespaceURI,"svg");
    svg.setAttribute("width","192");svg.setAttribute("height","192");svg.setAttribute("viewBox","-80 -80 160 160");
    const ink=getComputedStyle(group).color;
    for (const shape of group.children) {
      const s=getComputedStyle(shape);
      if (!shape.checkVisibility({visibilityProperty:true,opacityProperty:true})) continue;
      const copy=shape.cloneNode(true);copy.removeAttribute("class");
      copy.setAttribute("fill",s.fill==="none" ? "none" : s.fill===ink ? "black" : "white");
      copy.setAttribute("stroke",s.stroke==="none" ? "none" : "black");
      for(const attr of ["stroke-width","stroke-linejoin","stroke-linecap","stroke-dasharray"])copy.setAttribute(attr,s.getPropertyValue(attr));
      svg.append(copy);
    }
    const img=new Image();
    img.src="data:image/svg+xml;charset=utf-8,"+encodeURIComponent(new XMLSerializer().serializeToString(svg));
    await img.decode();
    const c=document.createElement("canvas");c.width=c.height=192;
    const ctx=c.getContext("2d");ctx.fillStyle="white";ctx.fillRect(0,0,192,192);ctx.drawImage(img,0,0);
    const hash=await crypto.subtle.digest("SHA-256",ctx.getImageData(0,0,192,192).data);
    return [...new Uint8Array(hash)].join(".");
  }));
}

