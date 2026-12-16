'use strict'
const {pages,rows,columns,tasks,script}=snapshot
const page=document.body.dataset.page
const $=id=>document.getElementById(id)
const main=$('main')
const modes={off:'Off',observe:'Observe',enforce:'Enforce'}
const names={hang:'Hanging test',build:'Slow build',compiler:'TypeScript',noise:'Noisy log',background:'Background job',service:'Named service',dirty:'Dirty worktree',parser:'Parser change'}
const metrics={ms:'Elapsed time',chars:'Characters',repeated:'Repeat failures',failures:'All failures'}
const esc=v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const num=v=>v==null?'—':v.toLocaleString('en-US')
const fmt=(v,k)=>v==null?'—':k==='ms'?(v/1000).toFixed(3)+'s':num(v)
const sum=(rs,k)=>rs.some(r=>r[k]!=null)?rs.reduce((s,r)=>s+Number(r[k]||0),0):null
const values=(a,b,k)=>[sum(a,k),sum(b,k)]
const pct=(a,b)=>a===b?'No change':a===0?'New':(b>a?'+':'−')+Math.abs((b-a)*100/a).toFixed(1)+'%'
const tone=(a,b)=>a===b?'flat':a<b?'more':'change'
const options=(dict,s)=>Object.entries(dict).map(([key,v])=>`<option value="${esc(key)}" ${s===key?'selected':''}>${esc(v)}</option>`).join('')
const select=(id,label,dict,s)=>`<select id="${id}" aria-label="${label}">${options(dict,s)}</select>`
const segment=(id,dict,s)=>`<div class="seg" id="${id}" role="group" aria-label="${id}">${Object.entries(dict).map(([k,v])=>`<button type="button" data-key="${k}" aria-pressed="${s===k}">${v}</button>`).join('')}</div>`
function connect(id,fn){
  $(id).onclick=e=>{
    if(!e.target.dataset.key)return
    for(const b of $(id).children)b.setAttribute('aria-pressed',String(b===e.target))
    fn(e.target.dataset.key)
  }
}
function title(h,sub,controls=''){
  return `<div class="row title"><div><div class="eyebrow">Entropy Trap &nbsp; / &nbsp; T20</div><h1>${h}</h1><p>${sub}</p></div>${controls}</div>`
}
const logo=`<svg viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="12" fill="#3254dd"/><g fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round"><path d="M9 11H31L9 29H31"/><path d="M9 17H17M23 23H31" stroke="#88ffe4"/></g></svg>`
document.querySelector('header').innerHTML=`<nav><a class="brand" href="index.html">${logo}T-SEDR</a><div class="links">${Object.entries(pages).map(([k,v])=>`<a href="${k}.html" ${page===k?'aria-current="page"':''}>${v}</a>`).join('')}</div><button id="print"><svg viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.7" fill="none" aria-hidden="true"><path d="M12 3v13m-6-6 6 6 6-6M4 16v5h16v-5"/></svg>Print / PDF</button></nav>`
$('print').onclick=()=>window.print()
function waves(){
  const lines=[]
  for(let i=0;i<58;i++){
    const f=i/57
    lines.push(`<path d="M0 ${195-108*f} C145 ${310-230*f} 175 ${-138+414*f} 348 ${112+24*f} S542 ${328-444*f} 720 ${44+185*f}" stroke="${i%9===0?'#befff6':'url(#spectrum)'}" stroke-opacity="${.46+.42*f}"/>`)
  }
  return `<svg viewBox="0 0 720 260" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="spectrum"><stop stop-color="#6376ff"/><stop offset=".52" stop-color="#65f7e1"/><stop offset="1" stop-color="#7ba2ff"/></linearGradient><linearGradient id="fade"><stop stop-color="#000"/><stop offset=".38" stop-color="#fff"/></linearGradient><mask id="cut"><rect width="720" height="260" fill="url(#fade)"/></mask><pattern id="dots" width="18" height="18" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".9" fill="#bfd2ff" opacity=".33"/></pattern></defs><g mask="url(#cut)"><rect width="720" height="260" fill="url(#dots)"/><g fill="none" stroke-width="1.1">${lines.join('')}</g></g></svg>`
}
function card(label,a,b,k,note){
  return `<article class="card"><div class="row"><h3>${label}</h3><span class="badge ${tone(a,b)}">${pct(a,b)}</span></div><div class="value">${fmt(a,k)} <span>→</span> ${fmt(b,k)}</div><p>${note}</p></article>`
}
const legend=(a,b)=>`<div class="key"><span><i class="dot"></i>${a}</span><span><i class="dot after"></i>${b}</span></div>`
function chart(a,b,k,left,right,round=null){
  const pairs=Object.keys(names).filter(t=>a.some(r=>r.task===t)).map(t=>[t,...values(a.filter(r=>r.task===t),b.filter(r=>r.task===t),k)])
  const max=Math.max(1,...pairs.flatMap(p=>p.slice(1)))
  return `<div><div class="scenario eyebrow"><span>Scenario</span><span class="empty"></span><span>${left}</span><span>${right}</span><span>Change</span></div>${pairs.map(([t,x,y])=>`<div class="scenario">${round===null?`<span>${names[t]}</span>`:`<a href="trials.html?task=${t}&round=${round}">${names[t]}</a>`}<div class="bars" aria-hidden="true">${[x,y].map(n=>`<i style="width:${100*n/max}%"></i>`).join('')}</div><span>${fmt(x,k)}</span><span>${fmt(y,k)}</span><span class="${tone(x,y)}">${x==null||y==null?'—':pct(x,y)}</span></div>`).join('')}</div>`
}
function overview(){
  let round='',k='ms',mode='enforce'
  main.innerHTML=title('Benchmark overview','8 scenarios · 2 rounds · 48 scripted trials',`<div class="tools"><b>Off</b><span class="small">compared with</span>${segment('mode',{enforce:'Enforce',observe:'Observe'},mode)}</div>`)+`
  <div id="summary" class="stack" aria-live="polite"></div>
  <section class="panel stack"><div class="row"><h2>Scenario comparison</h2>${segment('round',{'':'Both rounds','1':'Round 1','2':'Round 2'},round)}</div>
  <div class="row"><div class="tools">${select('metric','Measurement',metrics,k)}<label class="switch"><input id="noise" type="checkbox" checked>Include noisy log</label></div><div id="legend"></div></div>
  <div id="chart"></div><p class="small" id="caption"></p><div id="insight" class="note"></div></section>
  <section class="panel stack"><div class="row"><h2>All three modes</h2><a href="trials.html">Explore the trials →</a></div><div id="matrix"></div>
  <p class="small">Off disables tracking. The harness saw 12 recoveries in each mode across both rounds. Recovery counts below 12 can reflect filtering or disabled tracking. Character counts measure returned text in UTF-16 units. Token use was unavailable.</p></section>
  <div class="split"><section class="panel stack"><span class="tag">Rollout decision</span><h2>Keep observe as the default</h2><p>These scripted repairs cannot establish a general speedup. Keep native deadlines and fixed budgets with a 120-second fallback. Leave adaptive budgets opt-in and edit and repeat suggestions advisory.</p><p>Use <code>/tsedr doctor</code> and <code>/tsedr stats</code> to check predictions. Enable blocking with <code>/tsedr mode enforce</code>. Return to <code>/tsedr mode observe</code> to stop blocking or <code>/tsedr off</code> to disable everything.</p></section>
  <section class="panel stack"><span class="eyebrow">Evidence &amp; limits</span><h2>What the trials cover</h2><p>These are modes of one version. The 112 regression checks passed. Scripted actions cannot measure live model compliance or token cost. Service probes used pipes because the sandbox denied port binding.</p><p>Background trials exercised installed OMP after shell warm-up. Validation time can vary with local load.</p><a href="runner.html">See the method and rerun →</a></section></div>`
  function render(){
    const subset=rows.filter(r=>(!round||r.round===+round)&&($('noise').checked||r.task!=='noise'))
    const by=m=>subset.filter(r=>r.mode===m)
    const a=by('off'),b=by(mode),name=modes[mode]
    const [x,y]=values(a,b,'repeated')
    const why=mode==='enforce'?`The fourth unchanged TypeScript attempt was blocked in ${round?'this round':'each round'}. Validation passed after the fix.`:`Observe predicted ${sum(b,'predictedBlocks')} retry ${round?'block':'blocks'} and let every command run.`
    $('summary').innerHTML=`<section class="hero">${waves()}<div class="eyebrow">Off → ${name} &nbsp; / &nbsp; ${round?'Round '+round:'Both rounds'}${$('noise').checked?'':' · Noisy log excluded'}</div><div class="big">${x===y?'0%':Math.abs((y-x)/x*100).toFixed(1)+'%'}</div><h2>${x===y?'change in':'fewer'} repeat failures &nbsp; ${x} → ${y}</h2><p>${why}</p><a href="trials.html?task=compiler&round=${round}">Inspect compiler trials ↗</a></section>
    <div class="grid">${card('Validation time',...values(a,b,'ms'),'ms',`Sum of ${b.length} trials per mode`)}${card('Visible characters',...values(a,b,'chars'),'chars',`${b.filter(r=>r.chars!=null).length} foreground trials per mode`)}<article class="card"><div class="row"><h3>Passed validation</h3><span class="badge">Both modes</span></div><div class="value">${sum(b,'complete')} / ${b.length}</div><p>${sum(b,'falseInterventions')} false interventions · ${sum(b,'userEditsLost')} edits lost</p></article></div>`
    $('legend').innerHTML=legend('Off',name)
    $('chart').innerHTML=chart(a,b,k,'Off',name,round)
    $('caption').textContent=`${metrics[k]} · ${round?'One trial per scenario':'Sum of both rounds'} · Bars share a zero baseline. Change is relative to Off. A dash means unavailable.`
    $('insight').innerHTML=mode==='observe'?'Observation leaves Bash output intact. Timing and test status text can vary slightly between runs.':$('noise').checked?'<b>One log drives most of the savings.</b> The noisy assertion stayed visible in 310 characters per trial, down from 138,913. The full log was recoverable. Across both rounds, excluding that case reveals a 53.3% increase in visible characters.':'<b>Smaller results grew.</b> Compiler feedback increased from 420 to 1,045 characters per trial. Enforcement adds diagnostics and explains blocked retries.'
    const fields={complete:'Passed validations',ms:'Total validation time',failures:'Failed executions',repeated:'Repeat failures',predictedDiagnostics:'Predicted diagnostics',diagnostics:'Delivered diagnostics',predictedBlocks:'Predicted blocks',blocks:'Actual blocks',detectedRecoveries:'Recorded recoveries',falseInterventions:'False interventions',userEditsLost:'User edits lost in dirty trials',chars:'Visible characters',tokens:'Model tokens'}
    $('matrix').innerHTML=`<div class="small">${a.length} trials per mode · ${round?'Round '+round:'Both rounds'} · ${$('noise').checked?'All scenarios':'Noisy log excluded'}</div><div class="scroll"><table><thead><tr><th>Metric</th><th>Off</th><th>Observe</th><th>Enforce</th></tr></thead><tbody>${Object.entries(fields).map(([f,label])=>`<tr><td>${label}</td>${Object.keys(modes).map(m=>`<td>${fmt(sum(by(m),f),f)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
  }
  connect('mode',v=>{mode=v;render()})
  connect('round',v=>{round=v;render()})
  $('metric').onchange=e=>{k=e.target.value;render()}
  $('noise').onchange=render
  render()
}
function download(name,text){
  const url=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}))
  const link=document.createElement('a')
  link.download=name;link.href=url;link.click()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
}
function trials(){
  const params=new URLSearchParams(location.search)
  const fields={task:'Scenario',mode:'Mode',round:'Round',complete:'Result',ms:'Time',repeated:'Repeats',failures:'Failures',blocks:'Blocks',predictedBlocks:'Pred. blocks',diagnostics:'Diagnostics',predictedDiagnostics:'Pred. diag.',detectedRecoveries:'Recoveries',falseInterventions:'False actions',userEditsLost:'Edits lost',chars:'Characters',tokens:'Tokens',promoted:'Promoted',transport:'Transport'}
  main.innerHTML=title('Trial explorer','Inspect the individual results behind each comparison.','<button class="primary" id="export">Download CSV ↓</button>')+`
  <section class="panel stack"><div class="row"><div class="tools">${select('task','Scenario',{'':'All scenarios',...names},params.get('task'))}${select('mode','Mode',{'':'All modes',...modes},params.get('mode'))}${select('round','Round',{'':'Both rounds',1:'Round 1',2:'Round 2'},params.get('round')||'')}</div><button id="reset">Clear filters</button></div>
  <div id="info" aria-live="polite"></div>
  <section class="plot stack"><div class="row"><h3>Time to validation</h3><div class="key"><span><i class="dot"></i>Round 1</span><span><i class="dot after"></i>Round 2</span></div></div>
  <div id="plot"></div><small>Each dot represents one trial. The horizontal axis shows seconds from zero. Filter by scenario to see differences at a finer scale.</small></section><div class="scroll" tabindex="0" aria-label="Trials, scroll for all fields"><table id="table"></table></div>
  <p class="small">Scroll horizontally for all fields. Select a column heading to sort. A dash means unavailable or inapplicable. Predicted actions were counted silently. A trial can pass after several failed executions.</p></section>`
  let key='',dir=1,filtered
  const cell=(r,k)=>k==='task'?names[r.task]:k==='mode'?`<span class="badge ${r.mode==='off'?'flat':''}">${modes[r.mode]}</span>`:k==='complete'?r.complete?'Passed':'Failed':k==='ms'?`${fmt(r.ms,k)}<div class="mini"><i style="width:${r.ms/90}%"></i></div>`:fmt(r[k],k)
  function render(){
    filtered=rows.filter(r=>['task','mode','round'].every(f=>!$(f).value||String(r[f])===$(f).value))
    if(key)filtered.sort((a,b)=>{
      const value=r=>key==='task'?names[r.task]:r[key]
      const x=value(a),y=value(b)
      return x==null?Number(y!=null):y==null?-1:dir*((x>y)-(x<y))
    })
    $('info').innerHTML=`<div class="row"><h2>${filtered.length} of 48 trials</h2><span class="small">${sum(filtered,'complete')} passed · ${sum(filtered,'repeated')} repeat failures · ${fmt(sum(filtered,'ms'),'ms')} total</span></div>`
    const ceiling=Math.ceil(Math.max(...filtered.map(r=>r.ms))/100)*100
    $('plot').innerHTML=Object.entries(modes).map(([m,label])=>{
      const group=filtered.filter(r=>r.mode===m)
      if(!group.length)return ''
      return `<div class="strip"><b>${label}</b><div class="axis">${group.map(r=>`<a href="trials.html?task=${r.task}&mode=${m}&round=${r.round}" class="mark r${r.round}" style="left:${100*r.ms/ceiling}%" aria-label="${names[r.task]}, ${label}, round ${r.round}, ${fmt(r.ms,'ms')}" title="${names[r.task]} · Round ${r.round} · ${fmt(r.ms,'ms')}"></a>`).join('')}</div><span>${fmt(sum(group,'ms'),'ms')} total</span></div>`
    }).join('')+`<div class="strip"><span></span><div class="row"><span>0s</span><span>${ceiling/2000}s</span><span>${ceiling/1000}s</span></div></div>`
    $('table').innerHTML=`<thead><tr>${Object.entries(fields).map(([k,v])=>`<th ${key===k?`aria-sort="${dir===1?'ascending':'descending'}"`:''}><button data-sort="${k}">${v} ${key===k?dir===1?'↑':'↓':'↕'}</button></th>`).join('')}</tr></thead><tbody>${filtered.map(r=>`<tr>${Object.keys(fields).map(k=>`<td>${cell(r,k)}</td>`).join('')}</tr>`).join('')}</tbody>`
  }
  for(const f of ['task','mode','round'])$(f).onchange=render
  $('reset').onclick=()=>{for(const f of ['task','mode','round'])$(f).value='';key='';render()}
  $('table').onclick=e=>{
    const k=e.target.dataset.sort
    if(!k)return
    dir=key===k?-dir:1;key=k;render()
    $('table').querySelector(`[data-sort="${k}"]`).focus({preventScroll:true})
  }
  $('export').onclick=()=>download('tsedr-trials.csv',[columns.join(','),...filtered.map(r=>columns.map(k=>k==='complete'?r[k]?'True':'False':r[k]).join(','))].join('\n')+'\n')
  render()
}
function parseRun(text){
  const lines=text.trim().split(/\r?\n/)
  if(lines.length!==48)throw Error('Expected 48 records. Check the runner exit status and use the complete JSONL file.')
  const seen=new Set()
  const count=n=>Number.isSafeInteger(n)&&n>=0
  return lines.map((line,i)=>{
    let r
    try{r=JSON.parse(line)}catch{throw Error(`Invalid JSON on line ${i+1}.`)}
    const ref=rows.find(x=>x.task===r?.task&&x.mode===r?.mode&&x.round===r?.round)
    if(!ref||seen.has(ref))throw Error(`Unknown or duplicate trial on line ${i+1}.`)
    seen.add(ref)
    if(!['ms','failures','repeated','recoveries','falseInterventions','lost'].every(k=>count(r[k]))||
      typeof r.complete!=='boolean'||r.repeated>r.failures||
      ![r.blocks,r.diagnostics].every(pair=>Array.isArray(pair)&&pair.length===2&&pair.every(count))||
      (ref.chars!=null&&!count(r.chars)))throw Error(`Invalid measurements on line ${i+1}.`)
    return {...r,chars:ref.chars==null?null:r.chars,blocks:r.blocks[1],userEditsLost:r.task==='dirty'?r.lost:null}
  })
}
function runner(){
  const cmd='sh tests/tsedr/benchmark.sh > trials-$(date +%Y%m%d-%H%M%S).jsonl'
  main.innerHTML=title('Benchmark runner','Rerun the eight scenarios and compare the same mode across dates.')+`
  <section class="hero">${waves()}<div class="eyebrow">Offline workflow</div><h2>8 scenarios × 3 modes × 2 rounds</h2><p>Run the benchmark in the agent directory. Import the resulting file here. The browser reads the measurements locally and never executes shell commands.</p></section>
  <div class="split"><section class="panel stack"><h2>01 &nbsp; Run in Terminal</h2><p>Use the original workspace with the extension and test scripts. Put the tools below on PATH.</p><pre id="cmd">${esc(cmd)}</pre>
  <div class="tools"><button class="primary" id="copy">Copy command</button><span class="small" role="status" id="copied"></span></div>
  <p>Confirm a zero exit code and 48 JSON lines. Discard partial runs.</p></section>
  <section class="panel stack"><h2>02 &nbsp; Compare a new run</h2><p>Choose the generated JSONL file. The recorded baseline is 16 Dec 2026. Imported values clear when you leave this page.</p>
  <input type="file" accept=".jsonl,.ndjson,.txt" id="input" aria-label="New benchmark JSONL">
  <div class="tools">${select('mode','Mode for comparison',modes,'enforce')}${select('metric','Comparison metric',metrics,'ms')}</div>
  <p id="status" role="status">Waiting for a complete run.</p></section></div>
  <section id="comparison" class="panel stack" hidden></section>
  <section class="panel stack"><h2>Reproduction notes</h2><p>Recorded on macOS with OMP 19.6.1, Node 26.12.1, npm 11.20.0, TypeScript 5.9.3, Git 2.44.0 and GNU coreutils 9.11. Use the same machine, tools and settings for a fair comparison.</p>
  <p>Fresh temporary directories isolate the fixtures. Round one runs Off, Observe, Enforce. Round two reverses that order. Seven scenarios use scripted subprocesses. The background case uses installed OMP with a scripted assistant. The original service used pipes. Changing transport affects timing.</p>
  <p>Timing excludes CLI startup, session setup, Git seeding and background warm-up. Other fixture writes and validation are included. Local load varies. This benchmark has no live model or token metering.</p>
  <details><summary>View the benchmark.sh snapshot</summary><pre>${esc(script)}</pre></details></section>`
  $('copy').onclick=async()=>{
    try{await navigator.clipboard.writeText(cmd);$('copied').textContent='Copied'}
    catch{const range=document.createRange();range.selectNodeContents($('cmd'));const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);$('copied').textContent='Selected. Use ⌘C or Ctrl+C.'}
  }
  let run
  function render(){
    if(!run)return
    const m=$('mode').value,k=$('metric').value
    const a=rows.filter(r=>r.mode===m),b=run.filter(r=>r.mode===m)
    const changed=b.some(r=>r.task==='service'&&r.transport!=='stdio')
    const caution=sum(b,'falseInterventions')||sum(b,'userEditsLost')||sum(b,'complete')!==16
    $('comparison').hidden=false
    $('comparison').innerHTML=`<div class="row"><h2>${modes[m]} · ${metrics[k]}</h2>${legend('Recorded','New run')}</div>
    <div class="grid">${card('Time',...values(a,b,'ms'),'ms','16 trials per run')}${card('Repeat failures',...values(a,b,'repeated'),'repeated','Across both rounds')}${card('Visible characters',...values(a,b,'chars'),'chars','Foreground only')}</div>
    <div class="note"><b>${caution?'Review regressions before rollout.':'New run'}</b> ${sum(b,'complete')}/16 passed · ${sum(b,'blocks')} blocks · ${sum(b,'falseInterventions')} false interventions · ${sum(b,'userEditsLost')} edits lost. ${changed?'Service transport differs or is missing.':''}</div>${chart(a,b,k,'Recorded','New run')}<p class="small">Each row sums both rounds. Percentages compare the new run with the recorded run. A dash means unavailable.</p>`
  }
  $('mode').onchange=$('metric').onchange=render
  $('input').onchange=async()=>{
    const file=$('input').files[0]
    if(!file)return
    run=null;$('comparison').hidden=true
    try{
      if(file.size>1000000)throw Error('The file exceeds 1 MB. Choose the benchmark JSONL output.')
      const text=await file.text()
      if($('input').files[0]!==file)return
      run=parseRun(text)
      $('status').textContent=`48 records loaded from ${file.name}`
      render()
    }catch(e){$('status').textContent=e.message}
  }
}
function checklist(){
  const releases=[...new Set(tasks.map(t=>t.release))]
  const done=tasks.filter(t=>t.done).length
  main.innerHTML=title('Implementation checklist','Inspect the scope, acceptance checks and evidence for every task.')+`
  <section class="hero">${waves()}<div class="eyebrow">Six releases · T01 – T20</div><div class="big">${done} / ${tasks.length}</div><h2>Tasks completed</h2><p>112 regression checks passed at T20. Each segment below represents one completed task.</p><div class="stage" aria-hidden="true">${tasks.map(()=>'<i></i>').join('')}</div></section>
  <div class="row"><div class="tools"><input type="search" placeholder="Search tasks or evidence" aria-label="Search checklist" id="search">${select('release','Release',Object.fromEntries([['','All releases'],...releases.map(r=>[r,r.split(' · ')[0]])]),'')}</div><div class="tools"><span id="count" aria-live="polite"></span><button id="expand">Expand all</button></div></div><div id="tasks" class="stack"></div>`
  const markup=t=>esc(t).replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replace(/`([^`]+)`/g,'<code>$1</code>').replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>')
  let expanded=false
  function render(){
    const filtered=tasks.filter(t=>(!$('release').value||$('release').value===t.release)&&Object.values(t).join(' ').toLowerCase().includes($('search').value.toLowerCase().trim()))
    $('count').textContent=`${filtered.length} tasks`
    $('tasks').innerHTML=releases.map(rel=>{
      const group=filtered.filter(t=>t.release===rel)
      if(!group.length)return ''
      return `<section class="panel"><div class="row" style="margin-bottom:17px"><h2>${esc(rel)}</h2><span class="tag">${group.length} complete</span></div>${group.map(t=>`<details ${expanded?'open':''}><summary><span class="badge">${t.id}</span>${esc(t.title)}</summary><p>${markup(t.goal)}</p><p><strong>Acceptance check</strong><br>${markup(t.Verify)}</p><p><strong>Recorded evidence</strong><br>${markup(t.Evidence)}</p></details>`).join('')}</section>`
    }).join('')||'<p>No matches. Try a different release or search term.</p>'
  }
  $('expand').onclick=()=>{expanded=!expanded;$('expand').textContent=expanded?'Collapse all':'Expand all';render()}
  $('release').onchange=$('search').oninput=render
  render()
}
;({index:overview,trials,runner,checklist})[page]()
