import { childState, contentCode, isUse, parentPorts } from "./child";
import { flowSections } from "./child-flow";
import { expanded } from "./child-path";
import { linesAt } from "./connect";
import type { Schematic } from "./file";
import { equalData } from "./json";
import { childLink, findPart } from "./model";
import { findFluid } from "./names";
import { connectorPartners } from "./part-settings";
import type { Problem } from "./problems";

type Inspect = (file: Schematic, geometry: boolean, flow: boolean) => Problem[];

// A pinned revision is immutable and can be shared by many uses. Keep local
// coordinates and IDs in the cache. Qualify them only when reporting a use.
const geometryCache = new WeakMap<Schematic,Problem[]>();
const flowCache = new WeakMap<Schematic,Map<string,Problem[]>>();
function localGeometry(file: Schematic, inspect: Inspect) {
  let issues = geometryCache.get(file);
  if (!issues) {
    issues = inspect(file,true,false);
    geometryCache.set(file,issues);
  }
  return issues;
}

function flowIssues(file: Schematic, state: Schematic["states"][number], inspect: Inspect): Problem[] {
  let states = flowCache.get(file);
  if (!states) flowCache.set(file,states = new Map());
  const saved = states.get(state.id);
  if (saved) return saved;

  const issues: Problem[] = [];
  const attached = new Set(file.doc.lines.flatMap(l => [l.from,l.to].flatMap(e => "part" in e ? [e.part] : [])));
  const parts = file.doc.parts.flatMap(use => {
    if (!isUse(use)) return [use];
    const link = use[childLink], copy = link.copy;
    const {internal,boundary} = attached.has(use.id) ? flowSections(copy) : {internal:copy,boundary:undefined};
    const chosen = copy.states.find(s => s.id === childState(use,state.id))!;
    if (internal) for (const issue of flowIssues(internal,chosen,inspect)) {
      const message = issue.message.replace('In "' + chosen.name + '"', 'In "' + state.name + '"');
      issues.push({...issue, ...(issue.state && {state:state.id}), message:use.name + " / " + message,
        items:issue.items.map(i => ({id:use.id+"/"+i.id,name:use.name+" / "+i.name}))});
    }
    if (!boundary) return [];
    return [boundary === copy ? use : {...use,[childLink]:{...link,copy:boundary}}];
  });
  // Check the connected circuit with the actual parent pipes and states.
  const doc = parts.every((p,i) => p === file.doc.parts[i]) && parts.length === file.doc.parts.length ? file.doc : {...file.doc,parts};
  const positions = {...file.states[0]!.set,...state.set};
  const graph = doc.parts.some(isUse) ? expanded(doc,state.id,positions,file) : {doc,positions,fluids:file.fluids};
  for (const issue of inspect({...file,doc:graph.doc,fluids:graph.fluids,states:[{...state,set:graph.positions}]},false,true)) issues.push(issue);
  states.set(state.id,issues);
  return issues;
}

// A parent move can replace part and line objects while leaving every flow
// path intact. Keep one previous parent circuit for each immutable state.
interface Circuit { file: Schematic; issues: Problem[] }
const parentCircuits = new WeakMap<Schematic["states"][number],Circuit>();
function sameCircuit(a: Schematic, b: Schematic) {
  if (a.fluids !== b.fluids || a.naming !== b.naming || a.states[0] !== b.states[0] || a.doc.library !== b.doc.library) return false;
  const x=a.doc, y=b.doc;
  return x.parts.length===y.parts.length && x.lines.length===y.lines.length &&
    x.parts.every((p,i)=>{
      const q=y.parts[i]!;
      return p===q || p[childLink]===q[childLink] && equalData({...p,at:q.at,angle:q.angle},q);
    }) && x.lines.every((l,i)=>{
      const r=y.lines[i]!;
      return l===r || l.id===r.id && l.from===r.from && l.to===r.to && l.fluid===r.fluid;
    });
}
function parentFlow(file: Schematic, state: Schematic["states"][number], inspect: Inspect) {
  const last=parentCircuits.get(state);
  if (last && sameCircuit(last.file,file)) return last.issues;
  const issues=flowIssues(file,state,inspect);
  parentCircuits.set(state,{file,issues});
  return issues;
}

export function childProblems(file: Schematic, inspect: Inspect): Problem[] {
  const result: Problem[] = [];
  function visit(f: Schematic, path: string, prefix: string) {
    for (const problem of localGeometry(f,inspect))
      result.push({...problem,items:problem.items.map(item=>({id:path+item.id,name:prefix+item.name})),message:prefix+problem.message});
    for (const use of f.doc.parts.filter(isUse)) {
      const link=use[childLink], copy=link.copy, item={id:path+use.id,name:prefix+use.name};
      if (link.check!==contentCode(copy)) result.push({kind:"child-content",severity:"error",items:[item],
        message:"The stored content of "+item.name+" differs from its check code for revision "+link.revision+"."});
      for (const port of parentPorts(copy.doc)) {
        const parent = linesAt(f.doc,{part:use.id,port:port.id});
        if (!parent.length) result.push({kind:"open-port",severity:"warning",items:[item],
          message:"Port "+port.name+" on "+item.name+" is open."});
        const connector=port.connector && findPart(copy.doc,port.connector);
        const internal = connector ? [connector,...connectorPartners(copy.doc,connector)].flatMap(p=>linesAt(copy.doc,{part:p.id,port:"port"}))
          : copy.doc.lines.filter(l=>l.id===port.line);
        for (const a of parent) for (const b of internal) if (a.fluid && b.fluid) {
          const left = findFluid(f.fluids,a.fluid)?.name ?? a.fluid, right=findFluid(copy.fluids,b.fluid)?.name ?? b.fluid;
          if (left===right) continue;
          result.push({kind:"mixed-fluids",severity:"error",items:[item,{id:path+a.id,name:left}],
            message:"The line at port "+port.name+" of "+item.name+" carries "+left+", but the "+(/skid/i.test(copy.title) ? "skid" : "schematic")+"'s line carries "+right+"."});
        }
      }
      visit(copy,path+use.id+"/",prefix+use.name+" / ");
    }
  }
  visit(file,"","");
  const seen = new Set<string>();
  for (const state of file.states) {
    for (const problem of parentFlow(file,state,inspect)) {
      const key = JSON.stringify([problem.kind,problem.items,problem.state]);
      if (!seen.has(key)) result.push({...problem,items:problem.items.map(item=>({...item}))});
      seen.add(key);
    }
  }
  return result;
}
