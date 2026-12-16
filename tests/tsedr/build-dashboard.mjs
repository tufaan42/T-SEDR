// Regenerate offline data and page shells from the checked-in benchmark.
import { readFileSync, writeFileSync } from 'node:fs'
const file = name => new URL(name, import.meta.url)
const read = name => readFileSync(file(name), 'utf8').trim()
const [header, ...lines] = read('t20-results.csv').split(/\r?\n/)
const columns = header.split(',')
const rows = lines.map(line => {
  const cells = line.split(',')
  if (cells.length !== columns.length) throw Error('Unexpected CSV layout')
  return Object.fromEntries(columns.map((k,i) => [k, cells[i] === '' ? null :
    ['task','mode','transport'].includes(k) ? cells[i] : k === 'complete' ? cells[i]==='True' : Number(cells[i])]))
})
const tasks = []
let release
for (const line of read('../../T-SEDR-TASKS.md').split(/\r?\n/)) {
  if (line.startsWith('## v')) release = line.slice(3)
  const match = line.match(/^- \[(.)\] \*\*(T\d+) · (.+?)\.\*\* (.*)/)
  if (match) tasks.push({release, done:match[1]==='x', id:match[2], title:match[3], goal:match[4]})
  for (const key of ['Verify','Evidence']) {
    const prefix = '  - **'+key+'** '
    if (line.startsWith(prefix)) tasks.at(-1)[key] = line.slice(prefix.length)
  }
}
if(rows.length!==48 || tasks.length!==20 || tasks.some(t=>!t.Verify||!t.Evidence)) throw Error('Incomplete snapshot')
const pages = {index:'Overview', trials:'Trial explorer', runner:'Benchmark runner', checklist:'Checklist'}
const data = {pages,columns,rows,tasks,script:read('benchmark.sh')}
writeFileSync(file('dashboard/data.js'),'const snapshot = '+JSON.stringify(data,null,1)+';\n')
for (const [page,title] of Object.entries(pages)) {
  writeFileSync(file('dashboard/'+page+'.html'),`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<title>${title} · T-SEDR Entropy Trap</title>
<link rel="stylesheet" href="style.css">
<script defer src="data.js"></script>
<script defer src="app.js"></script>
</head>
<body data-page="${page}">
<a class="skip" href="#main">Skip to content</a>
<header></header>
<main id="main"><noscript>Enable JavaScript to view this offline report.</noscript></main>
<footer>T-SEDR &nbsp; / &nbsp; Entropy Trap <span>16 Dec 2026 · Scripted benchmark</span></footer>
</body>
</html>\n`)
}
