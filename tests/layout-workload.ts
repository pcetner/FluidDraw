/** Five-part pump rows sharing vertical return headers, with a dial, two
 * touching annotation strokes and a mix of connected and loose supplies. */
export function pumpBanks(count: number, lineCount: number, offset = 0) {
  const parts = [], junctions = [], lines = [], drawingNotes = [];
  const rows = count / 5;
  const part = (id: string, port: string) => ({part:id, port});
  const tee = (junction: string) => ({junction});
  for (let i = 0; i < rows; i++) {
    const x = offset + 1200 * Math.floor(i / 5), y = 220 * (i % 5);
    const id = (name: string) => name + i;
    for (const [name,type,dx,dy] of [
      ["inlet","ball-valve",100,0], ["pump","pump",220,0], ["check","check-valve",420,-20],
      ["valve","ball-valve",660,-20], ["dial","pressure-gauge",540,-100],
    ] as const) parts.push({id:id(name),type,at:[x+dx,y+dy]});
    junctions.push({id:id("tap"),at:[x+540,y-20]}, {id:id("return"),at:[x+800,y-20]});
    drawingNotes.push({id:id("dial-mark"),kind:"line",at:[x+540,y-90],width:0,height:-12},
      {id:id("mark-tip"),kind:"line",at:[x+540,y-102],width:6,height:0});
    lines.push([part(id("inlet"),"b"),part(id("pump"),"in")],
      [part(id("pump"),"out"),part(id("check"),"in")], [part(id("check"),"out"),tee(id("tap"))],
      [tee(id("tap")),part(id("valve"),"a")], [tee(id("tap")),part(id("dial"),"process")],
      [part(id("valve"),"b"),tee(id("return"))]);
    if (i % 5 && lines.length + (rows-i-1)*6 < lineCount) lines.push([tee("return"+(i-1)),tee(id("return"))]);
  }
  for (let i = 0; lines.length < lineCount; i++) {
    const x = offset+1200*Math.floor(i/5), y = 220*(i%5);
    lines.push([{point:[x-100,y]},part("inlet"+i,"a")]);
  }
  return JSON.stringify({format:"fluiddraw",version:1,parts,junctions,drawingNotes,
    lines:lines.map(([from,to],i) => ({id:"pipe"+i,from,to,fluid:"water"}))});
}
