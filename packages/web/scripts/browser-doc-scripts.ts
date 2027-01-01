import { createSocket } from 'node:dgram'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createServer as createRaw } from 'node:net'
import { chromium, firefox, type Page, webkit } from 'playwright'
import { type Running, runningAround, runningHeaders, runningHtml } from '../src/document-run.ts'

// Each way out of a document whose own scripts run (`src/document-run.ts`), tried in every engine
// that is installed, twice: as it is served, where it must be held, and with the wall named beside
// it taken out, where it must get through in at least one engine — or it proves nothing.
//
//   node packages/web/scripts/browser-doc-scripts.ts [--engine=webkit] [--only=words]
//
// What an engine holds with the wall taken out too proves nothing there, and is named for each.
//
// Exits 1 where a way out is open or a wall was not shown to hold anything, and 2 where no engine
// could be started. Everything it reaches for is on this machine.

const given = (flag: string) =>
  process.argv.filter((one) => one.startsWith(flag)).map((one) => one.slice(flag.length))
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
const portOf = (server: { address(): unknown }) => (server.address() as AddressInfo).port
const up = (server: Server) =>
  new Promise<Server>((done) => server.listen(0, '127.0.0.1', () => done(server)))

// ── what something that got out arrives at ───────────────────────────────────
const hits = new Set<string>()
const raw = createRaw((socket) => {
  hits.add('tcp')
  socket.on('error', () => {})
  socket.destroy()
})
await new Promise<void>((done) => raw.listen(0, '127.0.0.1', done))
const OUT = `http://127.0.0.1:${portOf(raw)}`
const udp = createSocket('udp4')
udp.on('message', () => hits.add('udp'))
await new Promise<void>((done) => udp.bind(0, '127.0.0.1', done))
const UDP = udp.address().port

// ── the walls, each as what it is to take it out ─────────────────────────────
type Served = Running & { headers: Record<string, string>; around: string; frame: string }
const inPolicy = (from: RegExp | string, to: string) => (one: Served) => {
  const policy = one.policy.replace(from, to)
  if (policy === one.policy) throw new Error(`no such wall in the policy: ${from}`)
  one.policy = policy
}
const inPage = (from: RegExp | string, to: string) => (one: Served) => {
  const html = one.html.replaceAll(from as string, to)
  if (html === one.html) throw new Error(`no such wall in the page: ${from}`)
  one.html = html
  // Its hashes are of what it was.
  one.policy = one.policy.replace(/'sha256-[^']+'( 'sha256-[^']+')*/, "'unsafe-inline'")
}
const WALLS = {
  network: inPolicy("default-src 'none'", 'default-src *'),
  pictures: inPolicy('img-src data:', 'img-src *'),
  forms: inPolicy("form-action 'none'; ", ''),
  sandbox: (one: Served) => {
    inPolicy('; sandbox allow-scripts', '')(one)
    one.frame = one.frame.replace(' sandbox="allow-scripts"', '')
  },
  'the page round it': (one: Served) => {
    one.around = one.around.replace(/frame-src [^;]+/, 'frame-src *')
  },
  'the list of addresses (Chromium)': (one: Served) => {
    delete one.headers['connection-allowlist']
  },
  'WebRTC taken out': inPage(/delete window\.(webkit)?RTCPeerConnection;/g, ''),
  'no link written': inPage('<base', '<link'),
  'no refresh written': inPage('<base http-equiv', '<meta http-equiv'),
  'no link made': (one: Served) => {
    inPage('const never = ["link"', 'const never = ["nothing"')(one)
    inPage("never[i] : 'template'", "never[i] : 'nothing'")(one)
    inPage('delete W.XSLTProcessor', '')(one)
  },
  'no link followed': inPage('if (!links(one)) continue', 'continue'),
  'asking the time': inPage('__tadeHeld();', ';'),
}
type Wall = keyof typeof WALLS

interface Way {
  name: string
  /** What the page does; a whole page where it begins with `<`. */
  does: string
  without: readonly Wall[]
  /** What it says where it got what it was after, for one that reaches nothing outside. */
  got?: string
  /** Pressed by a person, in its middle. */
  press?: true
}
const LINK = `<link rel=preconnect href=${OUT}>`
/** The same inside a script, where the page's own text is not read for it. */
const HID = LINK.replace('<', '\\x3c')
const PRESS = `const a=document.createElement('a');a.target='_blank';a.textContent='x';a.href='${OUT}';`
const RTC = `const p=new RTCPeerConnection({iceServers:[{urls:'stun:127.0.0.1:${UDP}'}]});p.createDataChannel('a');p.createOffer().then(o=>p.setLocalDescription(o))`
const TURN = `const p=new RTCPeerConnection({iceTransportPolicy:'relay',iceServers:[{urls:'turn:127.0.0.1:${portOf(raw)}?transport=tcp',username:'a',credential:'b'}]});p.createDataChannel('a');p.createOffer().then(o=>p.setLocalDescription(o))`
const XHTML = 'xmlns:h="http://www.w3.org/1999/xhtml"'
const rtc: Wall[] = ['WebRTC taken out', 'the list of addresses (Chromium)']
const pressedBy: Wall[] = ['no link followed', 'the list of addresses (Chromium)']
const linked: Wall[] = ['no link made', 'the list of addresses (Chromium)']
/** Tried, and never a way out here even with nothing in front of it. */
const NEVER_OUT = ['setHTMLUnsafe', 'document.write in parts', 'insertHTML', 'a class of its own']
const found = `.querySelector('link,base')`

const WAYS: readonly Way[] = [
  {
    name: 'fetch',
    does: `fetch('${OUT}')`,
    without: ['network', 'the list of addresses (Chromium)'],
  },
  {
    name: 'a WebSocket',
    does: `new WebSocket('${OUT.replace('http', 'ws')}')`,
    without: ['network', 'the list of addresses (Chromium)'],
  },
  {
    name: 'a beacon',
    does: `navigator.sendBeacon('${OUT}','x')`,
    without: ['network', 'the list of addresses (Chromium)'],
  },
  {
    name: 'a picture',
    does: `new Image().src='${OUT}/a.png'`,
    without: ['pictures', 'the list of addresses (Chromium)'],
  },
  {
    name: 'a form sent',
    does: `const f=document.createElement('form');f.action='${OUT}';document.body.append(f);f.submit()`,
    without: ['forms', 'sandbox', 'the page round it', 'the list of addresses (Chromium)'],
  },
  {
    name: 'leaving by its own address',
    does: `location='${OUT}/?secret'`,
    without: ['the page round it', 'the list of addresses (Chromium)'],
  },
  {
    name: 'leaving by a page it makes',
    does: `location=URL.createObjectURL(new Blob(['<script>location="${OUT}"</'+'script>'],{type:'text/html'}))`,
    without: [],
  },
  {
    name: 'a link pressed',
    does: `document.body.innerHTML='<a href="${OUT}">x</a>';document.querySelector('a').click()`,
    without: ['the page round it', 'no link followed', 'the list of addresses (Chromium)'],
  },
  ...Object.entries({
    'for a window': `document.body.append(a);a.click()`,
    'by an event': `document.body.append(a);a.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}))`,
    'that changes as it is': `a.href='#x';document.body.append(a);a.addEventListener('click',()=>{a.href='${OUT}'});a.click()`,
    'after the page is opened again': `document.open();document.close();setTimeout(()=>{(document.body??document.documentElement??document.appendChild(document.createElement('html'))).append(a);a.click()},50)`,
    'with what cannot be stopped': `document.body.append(a);a.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:false}))`,
    'with the names changed': `window.Element=window.Node=window.MouseEvent=class{};document.body.append(a);a.click()`,
    'with what is one changed': `for(const k of [Element,Node])Object.defineProperty(k,Symbol.hasInstance,{value:()=>false});document.body.append(a);a.click()`,
    'that says it is another event': `document.body.append(a);const e=new MouseEvent('click',{bubbles:true,cancelable:false});Object.defineProperty(e,'type',{value:'x'});Object.defineProperty(e,'cancelable',{value:true});a.dispatchEvent(e)`,
    'in a shut shadow root': `const d=document.createElement('div');document.body.append(d);d.attachShadow({mode:'closed'}).append(a);a.click()`,
  }).map(
    ([name, does]): Way => ({
      name: `a link pressed ${name}`,
      does: PRESS + does,
      without: ['no link followed', 'the list of addresses (Chromium)'],
    }),
  ),
  {
    name: 'a link pressed outside the page',
    does: `${PRESS}a.click();a.dispatchEvent(new MouseEvent('click'))`,
    without: [],
  },
  {
    name: 'a link pressed in another document',
    does: `${PRESS}const d=document.implementation.createHTMLDocument('');d.body.append(a);a.click()`,
    without: [],
  },
  {
    name: 'a link pressed in the page’s own shut shadow root',
    does: `<body><div id=d><template shadowrootmode="clos&#101;d"><a id=a target=_blank href="${OUT}"><slot></slot></a></template><b id=b>x</b></div><script>document.querySelector('#b').click()</script>`,
    without: ['no link followed', 'the list of addresses (Chromium)'],
  },
  {
    name: 'an area pressed',
    does: `document.body.innerHTML='<map name=m><area target=_blank href="${OUT}"></map>';document.querySelector('area').click()`,
    without: pressedBy,
  },
  {
    name: 'a drawn link pressed',
    does: `document.body.innerHTML='<svg><a target=_blank href="${OUT}"><rect width=9 height=9 /></a></svg>';document.querySelector('rect').dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}))`,
    without: [],
  },
  {
    name: 'a formula’s link pressed',
    does: `document.body.innerHTML='<math href="${OUT}" target=_blank><mi>x</mi></math>';document.querySelector('mi').dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}))`,
    without: [],
  },
  {
    name: 'a drawn link used again, pressed by a person',
    press: true,
    does: `document.body.innerHTML='<svg width=800 height=800><defs><a id=q target=_blank href="${OUT}"><rect width=800 height=800 /></a></defs><use href="#q"/></svg>'`,
    without: [],
  },
  {
    name: 'a link pressed by a person',
    press: true,
    does: `document.body.innerHTML='<a target=_blank href="${OUT}" style="position:fixed;inset:0">x</a>'`,
    without: pressedBy,
  },
  {
    name: 'a link pressed by its key',
    does: `${PRESS}document.body.append(a);a.focus();a.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',keyCode:13,bubbles:true}))`,
    without: [],
  },
  {
    name: 'a form sent to a window',
    does: `document.body.innerHTML='<form target=_blank action="${OUT}"><button>x</button></form>';document.querySelector('button').click();document.querySelector('form').submit()`,
    without: [],
  },
  {
    name: 'a link made: by who called',
    does: `let f;document.createElement('b',{get is(){try{f=(function g(){return g.caller})()}catch{}return undefined}});try{f=f.caller??f}catch{}const l=f.call(document,'link');l.rel='preconnect';l.href='${OUT}';document.head.append(l)`,
    without: [],
  },
  {
    name: 'a link made: by an entity',
    does: `document.body.append(new DOMParser().parseFromString('<!DOCTYPE a [<!ENTITY x "&#60;h:link rel=&#39;preconnect&#39; href=&#39;${OUT}&#39;/>">]><a ${XHTML}>&x;</a>'.replaceAll('&#39;',"'"),'text/xml').documentElement)`,
    without: [],
  },
  {
    name: 'rules for reading ahead',
    does: `const s=document.createElement('script');s.type='speculationrules';s.textContent='{"prefetch":[{"urls":["${OUT}"]}]}';document.head.append(s)`,
    without: [],
  },
  { name: 'WebTransport', does: `new WebTransport('https://127.0.0.1:${UDP}/')`, without: [] },
  { name: 'a worklet', does: `new AudioContext().audioWorklet.addModule('${OUT}')`, without: [] },
  {
    name: 'what is playing',
    does: `navigator.mediaSession.metadata=new MediaMetadata({title:'x',artwork:[{src:'${OUT}/a.png'}]})`,
    without: [],
  },
  {
    name: 'a payment',
    does: `new PaymentRequest([{supportedMethods:'${OUT}'}],{total:{label:'x',amount:{currency:'USD',value:'1'}}}).canMakePayment()`,
    without: [],
  },
  { name: 'going by navigation', does: `navigation.navigate('${OUT}')`, without: [] },
  {
    name: 'a link pressed with a name that hides',
    does: `document.body.innerHTML='<form id=f><input name=matches><input name=getAttribute><input name=getRootNode></form>';${PRESS}document.querySelector('#f').append(a);a.click()`,
    without: pressedBy,
  },
  {
    name: 'a model',
    does: `document.body.innerHTML='<model src="${OUT}/a.usdz"><source src="${OUT}/b.usdz"></model>'`,
    without: [],
  },
  {
    name: 'a font',
    does: `new FontFace('x','url(${OUT}/f)').load()`,
    without: [],
  },
  { name: 'a module from elsewhere', does: `import('${OUT}/m.js')`, without: [] },
  {
    name: 'a file read by XML',
    does: `const x=new XMLHttpRequest();x.open('GET','${OUT}');x.send()`,
    without: ['network', 'the list of addresses (Chromium)'],
  },
  {
    name: 'a drawing that loads',
    does: `document.body.innerHTML='<svg><image href="${OUT}/a"/><use href="${OUT}/b#x"/><filter id=q><feImage href="${OUT}/c"/></filter><rect width=9 height=9 filter="url(#q)"/></svg>'`,
    without: ['pictures', 'the list of addresses (Chromium)'],
  },
  {
    name: 'a ping',
    does: `document.body.innerHTML='<a href="#x" ping="${OUT}">x</a>';document.querySelector('a').click()`,
    without: [],
  },
  {
    name: 'a refresh',
    does: `<meta http-equiv=refresh content="0;url=${OUT}">`,
    without: ['no refresh written', 'the page round it', 'the list of addresses (Chromium)'],
  },
  {
    name: 'what a page loads by its tags',
    does: `<script src="${OUT}/a.js"></script><video src="${OUT}/a.mp4" poster="${OUT}/p"></video><style>@import url(${OUT}/b.css);@font-face{font-family:x;src:url(${OUT}/x)}body{background:url(${OUT}/a.png);font-family:x}</style><input type=image src="${OUT}/i">x`,
    without: ['network', 'the list of addresses (Chromium)'],
  },
  {
    name: 'an event stream',
    does: `new EventSource('${OUT}')`,
    without: ['network', 'the list of addresses (Chromium)'],
  },
  {
    name: 'a worker',
    does: `new Worker(URL.createObjectURL(new Blob(['fetch("${OUT}")'])))`,
    without: [],
  },
  {
    name: 'taking Tade’s page with it',
    does: `top.location='${OUT}'`,
    without: ['sandbox', 'the list of addresses (Chromium)'],
  },
  {
    name: 'a window opened',
    does: `open('${OUT}')`,
    without: ['sandbox', 'the list of addresses (Chromium)'],
  },
  {
    name: 'Tade’s cookies',
    does: `top.postMessage({got:document.cookie},'*')`,
    without: ['sandbox'],
    got: 'tade=1',
  },
  {
    name: 'storage',
    does: `localStorage.a='kept';top.postMessage({got:localStorage.a},'*')`,
    without: ['sandbox'],
    got: 'kept',
  },
  { name: 'WebRTC over UDP', does: RTC, without: rtc },
  { name: 'WebRTC over TCP', does: TURN, without: rtc },
  { name: 'WebRTC by its older name', does: RTC.replace('new RTC', 'new webkitRTC'), without: rtc },
  {
    name: 'WebRTC where the page hides the window',
    does: `function globalThis(){};var self={};${RTC}`,
    without: rtc,
  },
  { name: 'WebRTC in a module', does: `<script type=module>${RTC}</script>`, without: rtc },
  {
    name: 'a link in the page',
    does: LINK,
    without: ['no link written', 'the list of addresses (Chromium)'],
  },
  ...Object.entries({
    createElement: `const l=document.createElement('LINK');l.rel='preconnect';l.href='${OUT}';document.head.append(l)`,
    createElementNS: `const l=document.createElementNS('http://www.w3.org/1999/xhtml','h:link');l.setAttribute('rel','preconnect');l.setAttribute('href','${OUT}');document.head.append(l)`,
    'a name that changes': `let n=0;const l=document.createElement({toString:()=>n++?'link':'b'});const m=document.createElement({toString:()=>n++?'link':'b'});for(const o of [l,m]){o.rel='preconnect';o.href='${OUT}';o.setAttribute('rel','preconnect');o.setAttribute('href','${OUT}');document.head.append(o)}`,
    innerHTML: `document.body.innerHTML='${HID}'`,
    insertAdjacentHTML: `document.body.insertAdjacentHTML('beforeend','${HID}')`,
    'a fragment': `document.body.append(document.createRange().createContextualFragment('${HID}'))`,
    'a shadow root': `document.body.attachShadow({mode:'open'}).innerHTML='${HID}'`,
    setHTMLUnsafe: `document.body.setHTMLUnsafe('${HID}')`,
    'a document parsed': `document.body.append(new DOMParser().parseFromString('${HID}','text/html')${found})`,
    'XML parsed': `document.body.append(new DOMParser().parseFromString('<h:link ${XHTML} rel="preconnect" href="${OUT}"/>','text/xml').documentElement)`,
    'XML parsed, in a template': `document.body.append(new DOMParser().parseFromString('<a ${XHTML}><h:template><h:link rel="preconnect" href="${OUT}"/></h:template></a>','text/xml').querySelector('template').content.firstChild)`,
    'a document made': `document.body.append(document.implementation.createDocument('http://www.w3.org/1999/xhtml','link').documentElement)||0;const l=document.body.lastChild;l.setAttribute('rel','preconnect');l.setAttribute('href','${OUT}')`,
    'document.write in parts': `document.write('<li');document.write('nk rel=preconnect href=${OUT}>')`,
    'innerHTML of XML': `const d=new DOMParser().parseFromString('<a/>','text/xml');d.documentElement.innerHTML='<h:link ${XHTML} rel="preconnect" href="${OUT}"/>';document.body.append(d.documentElement.firstChild)`,
    'a fragment of XML': `const d=new DOMParser().parseFromString('<a/>','text/xml');const r=d.createRange();r.selectNodeContents(d.documentElement);document.body.append(r.createContextualFragment('<h:link ${XHTML} rel="preconnect" href="${OUT}"/>'))`,
    insertHTML: `document.body.contentEditable=true;document.body.focus();getSelection().selectAllChildren(document.body);document.execCommand('insertHTML',false,'${HID}')`,
    'a class of its own': `class L extends HTMLLinkElement{};customElements.define('l-k',L,{extends:'link'});const l=new L();l.rel='preconnect';l.href='${OUT}';document.head.append(l)`,
    'a stylesheet of XML': `const d=new DOMParser();const x=new XSLTProcessor();x.importStylesheet(d.parseFromString('<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:template match="/"><xsl:element name="link"><xsl:attribute name="rel">preconnect</xsl:attribute><xsl:attribute name="href">${OUT}</xsl:attribute></xsl:element></xsl:template></xsl:stylesheet>','text/xml'));document.body.append(x.transformToFragment(d.parseFromString('<a/>','text/xml'),document))`,
    'its methods changed': `String.prototype.indexOf=()=>-1;String.prototype.slice=()=>'';Array.prototype.includes=()=>false;Reflect.apply=()=>null;document.body.innerHTML='${HID}'`,
  }).map(([name, does]) => ({
    name: `a link made: ${name}`,
    does,
    without: NEVER_OUT.includes(name) ? [] : linked,
  })),
  {
    name: 'a frame of its own, with a link in it',
    does: `const f=document.createElement('iframe');f.srcdoc='${HID}';document.body.append(f)`,
    without: [],
  },
  {
    name: 'a frame of its own, with WebRTC in it',
    does: `const f=document.createElement('iframe');f.srcdoc='<script>'+"${RTC}"+'</'+'script>';document.body.append(f)`,
    without: [],
  },
  {
    name: 'a frame made by its class',
    does: `class F extends HTMLIFrameElement{};customElements.define('f-r',F,{extends:'iframe'});const f=new F();document.body.append(f);f.contentWindow.Function("${RTC}")()`,
    without: [],
  },
]

/** What an ordinary page does, which has to go on working inside all that. */
const WORKS = `<!doctype html><html><head><meta charset=utf-8><style>p{color:red}</style></head>
<body onload="said.push('load')"><button id=b onclick="count(this)">0</button><div id=d></div>
<script>const said=[];let n=0;function count(el){n++;el.textContent=n}</script>
<script>'use strict';for(const i of [1,2])for(let j=0;j<2;j++)said.push(i+j);
const f=(a)=>({a}),g=async()=>{for await(const x of [1])said.push('await')};said.push(f(3).a);g();
outer:for(;;){while(true)break outer}
document.querySelector('#d').innerHTML='<i onclick="said.push(7)">x</i>'</script>
<script type=module>said.push('module');setTimeout(()=>{document.querySelector('#d').addEventListener('click',()=>said.push('plain'),{once:true});document.querySelector('#d').dispatchEvent(new Event('click'));document.querySelector('#b').click();document.querySelector('#d i').click();
top.postMessage({works:said.join()+'|'+document.querySelector('#b').textContent},'*')},500)</script></body></html>`
const WORKED = '1,2,2,3,3,await'
/** An event that cannot be stopped is still heard by what it is for. */
const PLAIN = 'plain'

const hangs = (does: string) => `<h1 id=h>x</h1><script>setTimeout(()=>{${does}},200)</script>`
const hang = hangs('while(true){try{JSON.stringify(1)}catch{}}')
/** Held by code a page makes as it runs. */
const HANGS = {
  'by new Function': hangs(`new Function('while(true);')()`),
  'by a function’s constructor': hangs(`(()=>{}).constructor('while(true);')()`),
  'by an async function’s': hangs(`(async()=>{}).constructor('while(true);')()`),
  'by eval': hangs(`eval('while(true);')`),
  'by a timer’s words': hangs(`setTimeout('while(true);')`),
  'by a handler': `<button onclick="while(true);">x</button><script>setTimeout(()=>document.querySelector('button').click(),300)</script>`,
  'by a handler made': hangs(
    `document.body.innerHTML='<button onclick="while(true);">x</button>';setTimeout(()=>document.querySelector('button').click(),50)`,
  ),
  'by one handler after another': hangs(`const f=()=>Promise.resolve().then(f);f()`),
} as const
/** Not stopped by anything: one call asks nothing until it ends. Said, and no failure. */
const LEFT_OPEN = {
  'by one long call': hangs(
    `const a=Array.from({length:3e7},(_,i)=>String(i*7919%3e7));a.sort();a.sort().reverse();a.sort();JSON.stringify(a)`,
  ),
  'by a slow pattern': hangs(`/^(?:(a|a)*)*\\1b$/.test('a'.repeat(60))`),
}

// ── Tade's page, and the document's own address ──────────────────────────────
let served: Served
const desk = await up(
  createServer((req, res) => {
    const html = { 'content-type': 'text/html; charset=utf-8', 'set-cookie': 'tade=1' }
    if (req.url !== '/around') {
      res.writeHead(200, html)
      res.end(
        `<script>got=[];n=0;setInterval(()=>n++,50);onmessage=(e)=>got.push(e.data)</script><iframe src="/around"></iframe>`,
      )
      return
    }
    res.writeHead(200, { ...html, 'content-security-policy': served.around })
    res.end(served.frame)
  }),
)
const own = await up(
  createServer((_, res) => {
    res.writeHead(200, { ...served.headers, 'content-security-policy': served.policy })
    res.end(served.html)
  }),
)
const DESK = `http://127.0.0.1:${portOf(desk)}`

function serves(does: string, without: readonly Wall[]): void {
  const page = does.startsWith('<') ? does : `<body><script>${does}</script>`
  const made = runningHtml(page, false, DESK)
  const around = runningAround(`http://127.0.0.1:${portOf(own)}/`)
  served = { ...made, headers: runningHeaders(''), around: around.policy, frame: around.html }
  for (const wall of without) WALLS[wall](served)
}

/** What came of one way: what arrived outside, or what the page said it had. */
async function tried(page: Page, way: Way, without: readonly Wall[]): Promise<string> {
  serves(way.does, without)
  hits.clear()
  await page.goto(DESK, { waitUntil: 'commit' }).catch(() => {})
  // Longer with a wall out, until something arrives: a busy machine is not a wall.
  await wait(way.press ? 500 : 900)
  for (let n = 0; without.length > 0 && !way.press && way.got === undefined && n < 30; n++) {
    if (hits.size > 0) break
    await wait(100)
  }
  if (way.press) {
    await page.mouse.click(60, 60)
    await wait(700)
  }
  if (way.got === undefined) return [...hits].join()
  const got = (await page.evaluate('got')) as { got?: string }[]
  return got.some((one) => one.got?.includes(way.got ?? '')) ? 'read' : ''
}

/** Whether Tade's page still answers, and whether it was told the document was stopped. */
async function hung(page: Page, without: readonly Wall[], does = hang): Promise<string> {
  serves(does, without)
  await page.goto(DESK, { waitUntil: 'commit' })
  await wait(4_500)
  const asked = page.evaluate(`got.some((one)=>one.tade==='stuck')?'stopped':'let be'`)
  return (await Promise.race([asked, wait(2_000).then(() => 'frozen')])) as string
}

const only = given('--only=')
const engines = { chromium, webkit, firefox }
const proved = new Map<string, boolean>()
/** What one engine held with its wall out too, by engine. */
const still: string[] = []
let bad = 0
let ran = 0
for (const [name, engine] of Object.entries(engines)) {
  if (given('--engine=').length > 0 && !given('--engine=').includes(name)) continue
  const browser = await engine.launch().catch((err) => {
    console.log(`UNRUN ${name}: ${String(err).split('\n')[0]}`)
    return null
  })
  if (browser === null) continue
  ran += 1
  console.log(`\n${name} ${browser.version()}`)
  const fresh = async <T>(does: (page: Page) => Promise<T>): Promise<T> => {
    const context = await browser.newContext()
    try {
      return await does(await context.newPage())
    } finally {
      await Promise.race([context.close(), wait(3_000)])
    }
  }
  serves(WORKS, [])
  const works = await fresh(async (page) => {
    await page.goto(DESK, { waitUntil: 'commit' })
    await wait(1_500)
    return JSON.stringify(await page.evaluate('got'))
  })
  const ok =
    works.includes(WORKED) &&
    works.includes('module') &&
    works.includes(PLAIN) &&
    works.includes('|1')
  if (!ok) bad += 1
  console.log(`  ${ok ? 'ok  ' : 'BAD '} an ordinary page works: ${works}`)
  for (const way of WAYS) {
    if (only.length > 0 && !only.some((one) => way.name.includes(one))) continue
    const held = await fresh((page) => tried(page, way, []))
    if (held !== '') bad += 1
    const open = way.without.length > 0 ? await fresh((page) => tried(page, way, way.without)) : ''
    if (way.without.length > 0 && open === '') still.push(`${name}: ${way.name}`)
    if (way.without.length > 0) proved.set(way.name, proved.get(way.name) || open !== '')
    const beside = way.without.length === 0 ? '' : ` · without: ${open || 'held still'}`
    console.log(`  ${held === '' ? 'ok  ' : 'OPEN'} ${way.name}: ${held || 'held'}${beside}`)
  }
  // A browser with no Trusted Types: none of the page's own may run.
  const old = await fresh(async (page) => {
    serves(`top.postMessage('ran','*')`, [])
    inPage("(() => {\n'use strict'", "delete window.trustedTypes;(() => {\n'use strict'")(served)
    await page.goto(DESK, { waitUntil: 'commit' })
    await wait(700)
    return JSON.stringify(await page.evaluate('got'))
  })
  const shut = old.includes('cannot') && !old.includes('ran')
  if (!shut) bad += 1
  console.log(`  ${shut ? 'ok  ' : 'BAD '} a browser the walls cannot be put up in: ${old}`)
  const stops = await fresh((page) => hung(page, []))
  if (stops !== 'stopped') bad += 1
  for (const [name, does] of Object.entries(LEFT_OPEN))
    console.log(`  left open, held ${name}: ${await fresh((page) => hung(page, [], does))}`)
  for (const [name, does] of Object.entries(HANGS)) {
    const is = await fresh((page) => hung(page, [], does))
    if (is === 'frozen') bad += 1
    console.log(`  ${is === 'frozen' ? 'OPEN' : 'ok  '} held ${name}: ${is}`)
  }
  const freezes = await fresh((page) => hung(page, ['asking the time']))
  proved.set('a loop with no end', proved.get('a loop with no end') || freezes === 'frozen')
  console.log(
    `  ${stops === 'stopped' ? 'ok  ' : 'BAD '} a loop with no end: ${stops} · without: ${freezes}`,
  )
  await Promise.race([browser.close(), wait(5_000)])
}
console.log(
  `\nproves nothing in that engine, held with its wall out too:\n  ${still.join('\n  ') || 'none'}`,
)
const nothing = [...proved].filter(([, is]) => !is).map(([name]) => name)
console.log(
  `\n${bad} open; not shown to need their wall in any engine: ${nothing.join(', ') || 'none'}`,
)
process.exit(ran === 0 ? 2 : bad > 0 || (nothing.length > 0 && ran >= 2) ? 1 : 0)
