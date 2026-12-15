// Atalaya's page: the lanes of the day, the terminal cards (with what each one asks you, answered right on the
// card), the flow of the chosen terminal as a timeline, and a form to open a terminal.
//  - Text is set with textContent only (Trusted Types is on: no HTML strings anywhere).
//  - Positions are set through the CSSOM (element.style), which the strict CSP allows; no style attributes.
//  - Every write sends the CSRF token. In demo mode nothing is sent: the buttons only say what they would do.
//  - English and Spanish, chosen from the browser, with a selector. Light and dark themes.

import { createCompare } from './compare.js';

// ---------------------------------------------------------------------------------------------------------------
// Words

const TEXT = {
  en: {
    skip: 'Skip to the terminals',
    title: 'Your terminals',
    where: 'Atalaya, on this computer',
    language: 'Language',
    dark: 'Dark theme',
    openTerminal: 'Open a terminal',
    compareNav: 'Compare',
    today: 'Today',
    lgWorking: 'Working',
    lgPermission: 'Asks permission',
    lgAsking: 'Asks you',
    lgReady: 'Ready',
    lgFailed: 'Failed',
    terminals: 'Terminals',
    openTitle: 'Open a terminal',
    folder: 'Folder',
    subfolder: 'Sub-folder',
    optional: '(optional)',
    subfolderHint: 'for example: web/app',
    name: 'Name',
    nameHint: 'Lowercase letters, numbers and dashes, like fix-login.',
    task: 'Task',
    taskHint: 'What should this terminal do?',
    cancel: 'Cancel',
    close: 'Close',
    open: 'Open',
    states: {
      working: 'Working',
      needs_permission: 'Asks permission',
      asking: 'Asks you',
      plan_pending: 'Plan to approve',
      waits_in_terminal: 'Waits in its terminal',
      ready: 'Ready',
      stopped: 'Stopped',
      failed: 'Failed',
      unknown: 'Unknown',
    },
    summary: (n) => (n === 0 ? 'Nothing is running right now.' : n === 1 ? 'One terminal today.' : `${n} terminals today.`),
    waitingCount: (n) => (n === 1 ? 'One is waiting for you.' : `${n} are waiting for you.`),
    noneWaiting: 'None is waiting for you.',
    ago: (d) => `${d} ago`,
    stateAgo: (state, d) => `${state} ${d} ago`,
    since: (d) => `for ${d}`,
    flowSummary: (workflows, agents) => {
      const parts = [];
      if (workflows > 0) parts.push(workflows === 1 ? 'a workflow' : `${workflows} workflows`);
      if (agents > 0) parts.push(agents === 1 ? 'one agent' : `${agents} agents`);
      const text = parts.join(' and ');
      return text.charAt(0).toUpperCase() + text.slice(1);
    },
    // What a terminal asks
    perm: {
      Bash: 'Wants to run a command in your folder:',
      Write: 'Wants to create or overwrite a file:',
      Edit: 'Wants to change a file:',
      WebFetch: 'Wants to open a web page:',
      WebSearch: 'Wants to search the web:',
      Agent: 'Wants to start a subagent:',
      connector: (name) => `Wants to use a connector (${name}):`,
      other: (tool) => `Wants to use ${tool}:`,
    },
    questions: (n) => `Asks you ${n} questions:`,
    plan: 'Proposes a plan:',
    readPlan: 'Read the whole plan',
    allowOnce: 'Allow this once',
    deny: 'Deny',
    denyReason: 'Why? (optional, the terminal reads it)',
    sendDenial: 'Send the denial',
    approvePlan: 'Approve the plan',
    askChanges: 'Ask for changes',
    changesLabel: 'What should change?',
    sendChanges: 'Send the changes',
    otherAnswer: 'Answer something else',
    otherLabel: 'Your answer',
    sendAnswer: 'Send the answer',
    sendAnswers: 'Send the answers',
    forTerminal: (label, name) => `${label} (${name})`,
    sent: 'Sent. The terminal goes on by itself.',
    demoSent: (what) => `Demo: nothing was sent. A real run would ${what}.`,
    demoWhat: {
      allow: 'allow it once',
      deny: 'deny it',
      answer: 'send your answer',
      approve_plan: 'approve the plan',
      change_plan: 'ask for those changes',
    },
    already: 'It was already answered, probably in its terminal.',
    sendFailed: 'Nothing was sent: Atalaya is not answering. Try again in a moment.',
    viewOnly: 'Answer it in its terminal: this run of Atalaya only watches.',
    partialNote: 'Part of this was hidden (it looked like a secret) or cut because it is long, so Atalaya cannot show everything you would be allowing. Answer it in its terminal. You can still deny it here.',
    inTerminal: 'A dialog is open in its terminal. Answer it there:',
    attachHint: 'To type in this terminal, attach to it:',
    copy: 'Copy',
    copyCommand: (name) => `Copy the command to attach to ${name}`,
    copied: 'Copied.',
    copyFailed: 'Could not copy: select the command and copy it by hand.',
    answeredInTerminal: 'Answered in its terminal.',
    // Detail
    showFlow: (name) => `Show the flow of ${name}`,
    branch: (project, branch) => (branch ? `${project}, branch ${branch}` : project),
    lastLine: 'Last:',
    started: 'Started',
    subagent: 'Subagent',
    workflow: 'Workflow',
    agentsInParallel: (n) => (n === 1 ? 'One agent' : `${n} agents in parallel`),
    now: 'Now',
    nowState: (s) => `Now: ${s.toLowerCase()}`,
    node: {
      working: (d) => `Working, ${d}`,
      needs_permission: () => 'Asks permission',
      waiting: () => 'Waiting for you',
      done: (d) => (d ? `Done in ${d}` : 'Done'),
      failed: (d) => (d ? `Failed after ${d}` : 'Failed'),
      stopped: () => 'Stopped',
      unknown: () => 'Unknown',
    },
    noFlow: 'Nothing runs inside this terminal right now. Its subagents and workflows show up here, live, as soon as it starts one.',
    pickOne: 'Pick a terminal to see what runs inside it.',
    noTerminalsDetail: 'When a terminal starts, its subagents and workflows show up here as a timeline.',
    laneSr: (name, state, at) => `${name}: ${state} since ${at}`,
    lanesEmpty: 'The lanes fill in as your terminals work today.',
    // Empty list
    emptyTitle: 'Start a terminal and it shows up here',
    emptyText: 'Run claude in any folder, or use Open a terminal. Atalaya finds it within seconds.',
    emptyTextNoOpen: 'Run claude in any folder. Atalaya finds it within seconds.',
    // Open a terminal
    openIntro: 'Atalaya runs claude in the background in the folder you pick. The new terminal shows up in the list within seconds.',
    openDemo: 'Demo: fill it in and press Open. Nothing is opened.',
    openOff: 'Opening terminals is off in this run. Start Atalaya with the folders it may use, for example:',
    openOffCmd: 'atalaya --folder /path/to/projects',
    opened: (name) => `Opening ${name}. It shows up in the list in a few seconds.`,
    demoOpened: (name, folder) => `Demo: nothing was opened. A real run would start ${name} in ${folder}.`,
    openFailed: 'Atalaya is not answering. Nothing was opened.',
    // Banners
    bDemo: ['Demo: everything here is invented', 'The buttons say what they would do, but nothing is sent. Run atalaya without --demo to watch your own terminals.'],
    bStarting: ['Looking for your terminals', 'This takes a few seconds the first time.'],
    bReconnecting: ['Reconnecting to Atalaya', 'What you see may be a few seconds old. Answer once the connection is back.'],
    bDown: ['Atalaya is not answering', 'Start it again with the atalaya command and open the new link it prints. This page keeps trying meanwhile.'],
    bStopped: ['Atalaya stopped', 'Start it again with the atalaya command and open the new link it prints.'],
    bNoSession: ['Open Atalaya from its link', 'This page needs the link the atalaya command printed. Each link works once: restart Atalaya to get a new one.'],
    bUsed: ['That link was already used', 'Each link works once. Restart Atalaya to get a new one, or go back to the tab that used it.'],
    bNoClaude: ['Claude Code is not installed here', 'Atalaya cannot find the claude program. Install Claude Code, then restart Atalaya.'],
    bFailing: ['Atalaya cannot read your terminals right now', 'It keeps trying by itself. What you see may be old.'],
  },
  es: {
    skip: 'Saltar a las terminales',
    title: 'Tus terminales',
    where: 'Atalaya, en esta computadora',
    language: 'Idioma',
    dark: 'Tema oscuro',
    openTerminal: 'Abrir terminal',
    compareNav: 'Comparar',
    today: 'Hoy',
    lgWorking: 'Trabajando',
    lgPermission: 'Pide permiso',
    lgAsking: 'Te pregunta',
    lgReady: 'Lista',
    lgFailed: 'Falló',
    terminals: 'Terminales',
    openTitle: 'Abrir una terminal',
    folder: 'Carpeta',
    subfolder: 'Subcarpeta',
    optional: '(opcional)',
    subfolderHint: 'por ejemplo: web/app',
    name: 'Nombre',
    nameHint: 'Minúsculas, números y guiones, como arreglar-login.',
    task: 'Tarea',
    taskHint: '¿Qué debe hacer esta terminal?',
    cancel: 'Cancelar',
    close: 'Cerrar',
    open: 'Abrir',
    states: {
      working: 'Trabajando',
      needs_permission: 'Pide permiso',
      asking: 'Te pregunta',
      plan_pending: 'Plan por aprobar',
      waits_in_terminal: 'Te espera en su terminal',
      ready: 'Lista',
      stopped: 'Detenida',
      failed: 'Falló',
      unknown: 'Sin saber',
    },
    summary: (n) => (n === 0 ? 'No hay nada corriendo ahora.' : n === 1 ? 'Una terminal hoy.' : `${n} terminales hoy.`),
    waitingCount: (n) => (n === 1 ? 'Una te espera.' : `${n} te esperan.`),
    noneWaiting: 'Ninguna te espera.',
    ago: (d) => `hace ${d}`,
    stateAgo: (state, d) => `${state} hace ${d}`,
    since: (d) => `desde hace ${d}`,
    flowSummary: (workflows, agents) => {
      const parts = [];
      if (workflows > 0) parts.push(workflows === 1 ? 'un workflow' : `${workflows} workflows`);
      if (agents > 0) parts.push(agents === 1 ? 'un agente' : `${agents} agentes`);
      const text = parts.join(' y ');
      return text.charAt(0).toUpperCase() + text.slice(1);
    },
    perm: {
      Bash: 'Quiere ejecutar un comando en tu carpeta:',
      Write: 'Quiere crear o sobrescribir un archivo:',
      Edit: 'Quiere cambiar un archivo:',
      WebFetch: 'Quiere abrir una página web:',
      WebSearch: 'Quiere buscar en la web:',
      Agent: 'Quiere iniciar un subagente:',
      connector: (name) => `Quiere usar un conector (${name}):`,
      other: (tool) => `Quiere usar ${tool}:`,
    },
    questions: (n) => `Te hace ${n} preguntas:`,
    plan: 'Propone un plan:',
    readPlan: 'Leer el plan completo',
    allowOnce: 'Permitir esta vez',
    deny: 'Negar',
    denyReason: '¿Por qué? (opcional, la terminal lo lee)',
    sendDenial: 'Enviar la negativa',
    approvePlan: 'Aprobar el plan',
    askChanges: 'Pedir cambios',
    changesLabel: '¿Qué debe cambiar?',
    sendChanges: 'Enviar los cambios',
    otherAnswer: 'Responder otra cosa',
    otherLabel: 'Tu respuesta',
    sendAnswer: 'Enviar la respuesta',
    sendAnswers: 'Enviar las respuestas',
    forTerminal: (label, name) => `${label} (${name})`,
    sent: 'Enviado. La terminal sigue sola.',
    demoSent: (what) => `Demo: no se envió nada. En uso real se ${what}.`,
    demoWhat: {
      allow: 'permitiría esta vez',
      deny: 'negaría',
      answer: 'enviaría tu respuesta',
      approve_plan: 'aprobaría el plan',
      change_plan: 'pedirían esos cambios',
    },
    already: 'Ya estaba contestada, seguramente en su terminal.',
    sendFailed: 'No se envió nada: Atalaya no responde. Inténtalo en un momento.',
    viewOnly: 'Contéstala en su terminal: esta vez Atalaya solo vigila.',
    partialNote: 'Una parte se ocultó (parecía un secreto) o se recortó por larga, así que Atalaya no puede mostrarte todo lo que permitirías. Contéstala en la terminal. Aquí sí puedes negarla.',
    inTerminal: 'Hay un diálogo abierto en su terminal. Contéstalo ahí:',
    attachHint: 'Para escribir en esta terminal, conéctate a ella:',
    copy: 'Copiar',
    copyCommand: (name) => `Copiar la orden para conectarte a ${name}`,
    copied: 'Copiado.',
    copyFailed: 'No se pudo copiar: selecciona la orden y cópiala a mano.',
    answeredInTerminal: 'Se contestó en su terminal.',
    showFlow: (name) => `Ver el flujo de ${name}`,
    branch: (project, branch) => (branch ? `${project}, rama ${branch}` : project),
    lastLine: 'Lo último:',
    started: 'Empezó',
    subagent: 'Subagente',
    workflow: 'Workflow',
    agentsInParallel: (n) => (n === 1 ? 'Un agente' : `${n} agentes en paralelo`),
    now: 'Ahora',
    nowState: (s) => `Ahora: ${s.toLowerCase()}`,
    node: {
      working: (d) => `Trabajando, ${d}`,
      needs_permission: () => 'Pide permiso',
      waiting: () => 'Te espera',
      done: (d) => (d ? `Terminó en ${d}` : 'Terminó'),
      failed: (d) => (d ? `Falló tras ${d}` : 'Falló'),
      stopped: () => 'Detenido',
      unknown: () => 'Sin saber',
    },
    noFlow: 'Ahora no corre nada dentro de esta terminal. Sus subagentes y workflows aparecen aquí, en vivo, en cuanto empiece uno.',
    pickOne: 'Elige una terminal para ver lo que corre dentro.',
    noTerminalsDetail: 'Cuando empiece una terminal, sus subagentes y workflows aparecen aquí como línea de tiempo.',
    laneSr: (name, state, at) => `${name}: ${state} desde las ${at}`,
    lanesEmpty: 'Los carriles se llenan conforme tus terminales trabajan hoy.',
    emptyTitle: 'Empieza una terminal y aparece aquí',
    emptyText: 'Corre claude en cualquier carpeta, o usa Abrir terminal. Atalaya la encuentra en segundos.',
    emptyTextNoOpen: 'Corre claude en cualquier carpeta. Atalaya la encuentra en segundos.',
    openIntro: 'Atalaya corre claude de fondo en la carpeta que elijas. La terminal nueva aparece en la lista en segundos.',
    openDemo: 'Demo: llénalo y presiona Abrir. No se abre nada.',
    openOff: 'Abrir terminales está apagado esta vez. Arranca Atalaya con las carpetas que puede usar, por ejemplo:',
    openOffCmd: 'atalaya --folder /ruta/a/proyectos',
    opened: (name) => `Abriendo ${name}. Aparece en la lista en unos segundos.`,
    demoOpened: (name, folder) => `Demo: no se abrió nada. En uso real se abriría ${name} en ${folder}.`,
    openFailed: 'Atalaya no responde. No se abrió nada.',
    bDemo: ['Demo: todo lo que ves es inventado', 'Los botones dicen lo que harían, pero no se envía nada. Corre atalaya sin --demo para vigilar tus terminales.'],
    bStarting: ['Buscando tus terminales', 'La primera vez tarda unos segundos.'],
    bReconnecting: ['Reconectando con Atalaya', 'Lo que ves puede tener unos segundos de atraso. Contesta cuando vuelva la conexión.'],
    bDown: ['Atalaya no responde', 'Arráncalo de nuevo con la orden atalaya y abre el enlace nuevo que imprime. Mientras, esta página sigue intentando.'],
    bStopped: ['Atalaya se detuvo', 'Arráncalo de nuevo con la orden atalaya y abre el enlace nuevo que imprime.'],
    bNoSession: ['Abre Atalaya desde su enlace', 'Esta página necesita el enlace que imprimió la orden atalaya. Cada enlace sirve una vez: reinicia Atalaya para tener uno nuevo.'],
    bUsed: ['Ese enlace ya se usó', 'Cada enlace sirve una vez. Reinicia Atalaya para tener uno nuevo, o vuelve a la pestaña que lo usó.'],
    bNoClaude: ['Claude Code no está instalado aquí', 'Atalaya no encuentra el programa claude. Instala Claude Code y reinicia Atalaya.'],
    bFailing: ['Atalaya no puede leer tus terminales ahora', 'Sigue intentando solo. Lo que ves puede ser viejo.'],
  },
};

const WAITING = new Set(['needs_permission', 'asking', 'plan_pending', 'waits_in_terminal']);
const COMPACT = new Set(['ready', 'stopped', 'unknown']);
const RANK = { needs_permission: 0, asking: 0, plan_pending: 0, waits_in_terminal: 0, working: 1, failed: 2, ready: 3, unknown: 4, stopped: 5 };
const NARROW = '(max-width: 1080px)';

// ---------------------------------------------------------------------------------------------------------------
// State

const terminals = new Map();
const flows = new Map();
const lanes = new Map();
const waits = new Map();
/** Waits answered from this page: id -> 'sent' | 'demo:<decision>'. */
const answered = new Map();
/** Wait elements, kept while the wait is open so what you type survives the live updates. */
const waitEls = new Map();
/** The CSRF token: handed out only by the key exchange and kept in this tab's sessionStorage (never in a cookie). */
let csrf = readCsrf();
let can = { answer: false, open: false };
let folders = [];
let selected = null;
let health = 'starting';
let demo = false;
/** connecting | live | reconnecting | down | stopped | nosession | usedlink */
let conn = 'connecting';
let lang = pickLanguage();
let theme = pickTheme();

function pickLanguage() {
  const saved = readSaved('atalaya-lang');
  if (saved === 'en' || saved === 'es') return saved;
  const asked = (navigator.languages ?? [navigator.language ?? 'en']).find((l) => /^(en|es)\b/i.test(l)) ?? 'en';
  return asked.toLowerCase().startsWith('es') ? 'es' : 'en';
}

function pickTheme() {
  const saved = readSaved('atalaya-theme');
  if (saved === 'light' || saved === 'dark') return saved;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function readSaved(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function save(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private windows may refuse: the choice still holds for this visit.
  }
}

const T = () => TEXT[lang];

// ---------------------------------------------------------------------------------------------------------------
// Small helpers

const $ = (id) => document.getElementById(id);

/** Creates an element: el('p', { class: 'x', k: 'focus-key', text: '...' }, ...children). */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'k') node.dataset.k = value;
    else if (key === 'on') for (const [type, fn] of Object.entries(value)) node.addEventListener(type, fn);
    else if (key in node && typeof value !== 'string') node[key] = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) node.append(child);
  return node;
}

function button(label, onClick, props = {}) {
  return el('button', { type: 'button', class: 'btn', ...props, on: { click: onClick } }, label);
}

function clock(ms) {
  return new Intl.DateTimeFormat(lang === 'es' ? 'es-MX' : 'en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ms);
}

function span(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 10) return s % 60 === 0 ? `${m} min` : `${m} min ${s % 60} s`;
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 === 0 ? `${h} h` : `${h} h ${m % 60} min`;
}

/** How long ago, rounded the way people say it: seconds, then minutes, then hours. */
function ago(ms) {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  return span(s * 1000 - (s % 60) * 1000);
}

function stateName(state) {
  return T().states[state] ?? T().states.unknown;
}

function terminalName(id) {
  return terminals.get(id)?.name ?? '';
}

let noticeTimer = 0;
function say(text) {
  const box = $('notice');
  box.textContent = text;
  box.hidden = text === '';
  clearTimeout(noticeTimer);
  if (text !== '') noticeTimer = setTimeout(() => say(''), 6000);
}

/** Keeps keyboard focus on "the same" control across a re-render (elements carry a data-k key). */
function keepingFocus(fn) {
  const active = document.activeElement;
  const key = active instanceof HTMLElement ? active.dataset.k : undefined;
  fn();
  if (key === undefined || document.activeElement === active) return;
  const again = document.querySelector(`[data-k="${CSS.escape(key)}"]`);
  if (again instanceof HTMLElement) again.focus({ preventScroll: true });
}

// ---------------------------------------------------------------------------------------------------------------
// Talking to the server

/** POST JSON with the CSRF token; returns { ok, status, body } (status 0 when the server did not answer). */
function readCsrf() {
  try {
    return sessionStorage.getItem('atalaya-csrf') ?? '';
  } catch {
    return '';
  }
}

function saveCsrf(token) {
  csrf = token;
  try {
    sessionStorage.setItem('atalaya-csrf', token);
  } catch {
    // Without sessionStorage the token lives in memory only: a reload then needs the link again.
  }
}

/** GET with the CSRF token: the cookie alone proves nothing (the browser sends it to every localhost port). */
function get(path) {
  return fetch(path, { headers: { 'X-Atalaya-CSRF': csrf } });
}

async function send(path, payload) {
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Atalaya-CSRF': csrf },
      body: JSON.stringify(payload),
    });
    const body = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, body };
  } catch {
    return { ok: false, status: 0, body: {} };
  }
}

async function answer(wait, payload) {
  if (demo) {
    answered.set(wait.id, `demo:${payload.decision}`);
    refreshWait(wait.id);
    say(T().demoSent(T().demoWhat[payload.decision]));
    return;
  }
  const result = await send(`/api/waits/${wait.id}/answer`, payload);
  if (result.ok) {
    answered.set(wait.id, 'sent');
    refreshWait(wait.id);
    return say(T().sent);
  }
  if (result.status === 409 || result.status === 404) return say(T().already);
  say(result.status === 0 ? T().sendFailed : (result.body.message ?? T().sendFailed));
}

// ---------------------------------------------------------------------------------------------------------------
// What a terminal asks: one block per wait, answered right on the card

function permissionTitle(wait) {
  const p = T().perm;
  if (wait.tool === 'Bash' || wait.tool === 'Write' || wait.tool === 'WebFetch' || wait.tool === 'WebSearch') return p[wait.tool];
  if (wait.tool === 'Edit' || wait.tool === 'MultiEdit' || wait.tool === 'NotebookEdit') return p.Edit;
  if (wait.tool === 'Agent' || wait.tool === 'Task') return p.Agent;
  if (wait.tool.startsWith('mcp__')) return p.connector(wait.tool.split('__')[1] ?? '?');
  return p.other(wait.tool);
}

/** A "more" area (reason, changes, other answer) that opens under the buttons. */
function moreArea(wait, key, labelText, sendLabel, onSend, multiline = true) {
  const id = `${key}-${wait.id}`;
  const field = multiline
    ? el('textarea', { id, k: id, rows: 2, maxLength: 2000 })
    : el('input', { id, k: id, type: 'text', maxLength: 2000, autocomplete: 'off' });
  const box = el(
    'div',
    { class: 'more', hidden: true },
    el('label', { for: id, text: labelText }),
    field,
    el(
      'div',
      { class: 'acts' },
      button(sendLabel, () => onSend(field.value.trim()), { class: 'btn prim', k: `${id}-send` }),
      button(T().cancel, () => {
        box.hidden = true;
        box.previousElementSibling?.querySelector('[data-opens]')?.focus();
      }, { k: `${id}-cancel` }),
    ),
  );
  const toggle = () => {
    box.hidden = !box.hidden;
    if (!box.hidden) field.focus();
  };
  return { box, toggle };
}

function waitBlock(wait) {
  const t = T();
  const who = terminalName(wait.terminalId);
  const ask = el('div', { class: 'ask', 'data-wait': wait.id });
  const box = el('div', { class: 'ask-box' });
  ask.append(box);

  if (wait.kind === 'permission') {
    box.append(el('p', { class: 'ask-title', text: permissionTitle(wait) }), el('code', { text: wait.detail ?? wait.summary }));
  } else if (wait.kind === 'plan') {
    box.append(el('p', { class: 'ask-title', text: t.plan }), el('code', { text: wait.summary }));
    if (wait.detail && wait.detail !== wait.summary) {
      box.append(el('details', {}, el('summary', { text: t.readPlan, k: `plan-${wait.id}` }), el('pre', { text: wait.detail })));
    }
  } else {
    const qs = wait.questions ?? [];
    box.append(el('p', { class: 'ask-title', text: qs.length > 1 ? t.questions(qs.length) : (qs[0]?.question ?? wait.summary) }));
  }

  const state = answered.get(wait.id);
  if (state !== undefined) {
    ask.append(el('p', { class: 'sent', text: state === 'sent' ? t.sent : t.demoSent(t.demoWhat[state.slice(5)] ?? '') }));
    return ask;
  }
  if (!can.answer && !demo) {
    ask.append(el('p', { class: 'note', text: t.viewOnly }));
    return ask;
  }
  const label = (text) => t.forTerminal(text, who);

  if (wait.kind === 'permission') {
    const deny = moreArea(wait, 'deny', t.denyReason, t.sendDenial, (message) => void answer(wait, message ? { decision: 'deny', message } : { decision: 'deny' }));
    // When part of what would be allowed was hidden or cut, there is no "Allow": only the terminal can say yes.
    const canAllow = !wait.partial && (wait.accepts ?? []).includes('allow');
    if (!canAllow) ask.append(el('p', { class: 'note', text: t.partialNote }));
    ask.append(
      el(
        'div',
        { class: 'acts' },
        ...(canAllow ? [button(t.allowOnce, () => void answer(wait, { decision: 'allow' }), { class: 'btn prim', k: `allow-${wait.id}`, 'aria-label': label(t.allowOnce) })] : []),
        button(t.deny, deny.toggle, { k: `deny-${wait.id}`, 'aria-label': label(t.deny), 'data-opens': '' }),
      ),
      deny.box,
    );
  } else if (wait.kind === 'plan') {
    const change = moreArea(wait, 'change', t.changesLabel, t.sendChanges, (message) => void answer(wait, { decision: 'change_plan', message }));
    ask.append(
      el(
        'div',
        { class: 'acts' },
        button(t.approvePlan, () => void answer(wait, { decision: 'approve_plan' }), { class: 'btn prim', k: `approve-${wait.id}`, 'aria-label': label(t.approvePlan) }),
        button(t.askChanges, change.toggle, { k: `change-${wait.id}`, 'aria-label': label(t.askChanges), 'data-opens': '' }),
      ),
      change.box,
    );
  } else ask.append(...questionControls(wait, label));
  return ask;
}

function questionControls(wait, label) {
  const t = T();
  const qs = wait.questions ?? [];
  const first = qs[0];
  // One question with one choice: each option is a button, as in the terminal.
  if (qs.length === 1 && first !== undefined && !first.multiSelect) {
    const other = moreArea(wait, 'other', t.otherLabel, t.sendAnswer, (text) => {
      if (text !== '') void answer(wait, { decision: 'answer', answers: { [first.question]: text } });
    }, false);
    return [
      el(
        'div',
        { class: 'acts' },
        first.options.map((option, i) =>
          button(
            [el('span', { text: option.label }), option.description ? el('small', { text: option.description }) : null],
            () => void answer(wait, { decision: 'answer', answers: { [first.question]: option.label } }),
            { class: 'btn opt', k: `opt-${wait.id}-${i}`, 'aria-label': label(option.label) },
          ),
        ),
        button(t.otherAnswer, other.toggle, { class: 'btn quiet', k: `other-${wait.id}`, 'aria-label': label(t.otherAnswer), 'data-opens': '' }),
      ),
      other.box,
    ];
  }
  // Several questions, or several choices: a small form.
  const inputs = [];
  const sets = qs.map((q, qi) => {
    const picks = q.options.map((option, i) => {
      const input = el('input', { type: q.multiSelect ? 'checkbox' : 'radio', name: `${wait.id}-q${qi}`, value: option.label, k: `q-${wait.id}-${qi}-${i}` });
      return { input, row: el('label', { class: 'choice' }, input, el('span', {}, option.label, option.description ? el('small', { text: option.description }) : null)) };
    });
    const otherId = `q-${wait.id}-${qi}-other`;
    const other = el('input', { type: 'text', id: otherId, k: otherId, maxLength: 2000, autocomplete: 'off' });
    inputs.push({ question: q.question, picks: picks.map((p) => p.input), other });
    return el(
      'fieldset',
      {},
      el('legend', { text: q.question }),
      picks.map((p) => p.row),
      el('div', { class: 'more' }, el('label', { for: otherId, text: t.otherLabel }), other),
    );
  });
  const sendAll = button(
    t.sendAnswers,
    () => {
      const answers = {};
      for (const { question, picks, other } of inputs) {
        const chosen = picks.filter((p) => p.checked).map((p) => p.value);
        answers[question] = other.value.trim() !== '' ? other.value.trim() : chosen.join(', ');
      }
      void answer(wait, { decision: 'answer', answers });
    },
    { class: 'btn prim', k: `send-${wait.id}`, 'aria-label': label(t.sendAnswers) },
  );
  return [el('div', { class: 'more' }, sets), el('div', { class: 'acts' }, sendAll)];
}

function waitElement(wait) {
  let node = waitEls.get(wait.id);
  if (node === undefined) {
    node = waitBlock(wait);
    waitEls.set(wait.id, node);
  }
  return node;
}

function refreshWait(id) {
  waitEls.delete(id);
  render();
}

// ---------------------------------------------------------------------------------------------------------------
// The attach command (Claude Code's own way to type into a background terminal)

function attachRow(t) {
  const command = `claude attach ${t.id.slice(0, 8)}`;
  return el(
    'div',
    { class: 'cmd-row' },
    el('code', { class: 'cmd', text: command }),
    button(T().copy, () => {
      navigator.clipboard.writeText(command).then(
        () => say(T().copied),
        () => say(T().copyFailed),
      );
    }, { class: 'btn quiet', k: `copy-${t.id}`, 'aria-label': T().copyCommand(t.name) }),
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Rendering

function ordered() {
  return [...terminals.values()].sort((a, b) => {
    const ra = RANK[a.state] ?? 4;
    const rb = RANK[b.state] ?? 4;
    if (ra !== rb) return ra - rb;
    // Waiting: the one waiting longest first. Otherwise: the most recent change first.
    return ra === 0 ? a.sinceMs - b.sinceMs : b.sinceMs - a.sinceMs;
  });
}

function applyStatic() {
  const t = T();
  document.documentElement.lang = lang;
  document.documentElement.dataset.theme = theme;
  for (const node of document.querySelectorAll('[data-t]')) node.textContent = t[node.dataset.t] ?? '';
  for (const node of document.querySelectorAll('[data-tp]')) node.setAttribute('placeholder', t[node.dataset.tp] ?? '');
  $('lang').value = lang;
  const toggle = $('theme');
  toggle.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false');
  document.title = waitingCount() > 0 ? `(${waitingCount()}) Atalaya` : 'Atalaya';
}

function waitingCount() {
  let n = 0;
  for (const t of terminals.values()) if (WAITING.has(t.state)) n++;
  return n;
}

function renderSummary() {
  const t = T();
  const n = terminals.size;
  const waiting = waitingCount();
  const box = $('summary');
  // While Atalaya is unreachable the list may be stale or empty: say nothing rather than "nothing runs".
  if (n === 0 && conn !== 'live') return box.replaceChildren();
  box.replaceChildren(t.summary(n));
  if (n > 0) box.append(' ', waiting > 0 ? el('span', { class: 'waiting', text: t.waitingCount(waiting) }) : t.noneWaiting);
}

function renderBanner() {
  const t = T();
  let pick = null;
  let tone = 'warn';
  let busy = false;
  if (conn === 'nosession') [pick, tone] = [t.bNoSession, 'bad'];
  else if (conn === 'usedlink') [pick, tone] = [t.bUsed, 'bad'];
  else if (conn === 'down') [pick, tone, busy] = [t.bDown, 'bad', true];
  else if (conn === 'stopped') [pick, tone] = [t.bStopped, 'bad'];
  else if (conn === 'reconnecting') [pick, busy] = [t.bReconnecting, true];
  else if (health === 'no_claude') [pick, tone] = [t.bNoClaude, 'bad'];
  else if (health === 'failing') pick = t.bFailing;
  else if (demo) [pick, tone] = [t.bDemo, 'info'];
  else if (health === 'starting' || conn === 'connecting') [pick, tone, busy] = [t.bStarting, 'info', true];
  const banner = $('banner');
  banner.hidden = pick === null;
  if (pick === null) return;
  banner.dataset.tone = tone;
  banner.dataset.busy = busy ? 'yes' : 'no';
  $('banner-title').textContent = pick[0];
  $('banner-text').textContent = pick[1];
}

function laneOrder() {
  return [...terminals.values()].sort((a, b) => (lanes.get(a.id)?.[0]?.fromMs ?? a.sinceMs) - (lanes.get(b.id)?.[0]?.fromMs ?? b.sinceMs));
}

function renderLanes() {
  const t = T();
  const now = Date.now();
  const list = laneOrder();
  const box = $('lanes');
  const hours = $('hours');
  box.replaceChildren();
  hours.replaceChildren();
  $('lanes-empty').hidden = list.length > 0;
  if (list.length === 0) $('lanes-empty').textContent = t.lanesEmpty;
  hours.parentElement.hidden = list.length === 0;
  if (list.length === 0) return;
  // The window: from the hour before the first stretch (at least one hour, at most twelve) until now.
  let first = now;
  for (const term of list) first = Math.min(first, lanes.get(term.id)?.[0]?.fromMs ?? term.sinceMs);
  const hour = 3600_000;
  const start = Math.max(now - 12 * hour, Math.min(now - hour, Math.floor(first / hour) * hour));
  const total = now - start;
  const pct = (ms) => `${(((ms - start) / total) * 100).toFixed(3)}%`;

  for (const term of list) {
    const segments = lanes.get(term.id) ?? [{ state: term.state, fromMs: term.sinceMs }];
    const track = el('div', { class: 'track', 'aria-hidden': 'true' });
    segments.forEach((seg, i) => {
      const from = Math.max(seg.fromMs, start);
      const to = Math.min(now, segments[i + 1]?.fromMs ?? now);
      if (to <= from) return;
      const bar = el('i', { class: `seg st-${seg.state}` });
      bar.style.left = pct(from);
      bar.style.width = `${(((to - from) / total) * 100).toFixed(3)}%`;
      track.append(bar);
    });
    const nowLine = el('span', { class: 'now' });
    nowLine.style.left = '100%';
    track.append(nowLine);
    const last = segments.at(-1) ?? { state: term.state, fromMs: term.sinceMs };
    const nameBtn = button(term.name, () => choose(term.id), { class: 'lane-name', tabIndex: -1, 'aria-hidden': 'true' });
    box.append(
      el(
        'li',
        { class: `lane${term.id === selected ? ' sel' : ''}`, 'aria-current': term.id === selected ? 'true' : null },
        nameBtn,
        track,
        el('span', { class: 'sr', text: t.laneSr(term.name, stateName(last.state).toLowerCase(), clock(last.fromMs)) }),
      ),
    );
  }

  // Hour marks: every hour, or every two or three when the lanes are narrow.
  const width = box.querySelector('.track')?.clientWidth ?? 600;
  const perMark = Math.max(1, Math.ceil((total / hour) * (64 / Math.max(width, 1))));
  for (let mark = Math.ceil(start / hour) * hour; mark < now; mark += hour) {
    const h = Math.round(mark / hour);
    if (h % perMark !== 0) continue;
    const at = (mark - start) / total;
    if (at > 0.88) continue;
    const label = el('span', { text: clock(mark) });
    label.style.left = pct(mark);
    if (at < 0.04) label.style.transform = 'none';
    hours.append(label);
  }
  const end = el('span', { class: 'end', text: t.now.toLowerCase() });
  end.style.left = '100%';
  hours.append(end);
}

function flowStats(id) {
  const nodes = flows.get(id) ?? [];
  let workflows = 0;
  let agents = 0;
  for (const n of nodes) {
    if (n.kind === 'workflow') workflows++;
    else if (n.kind === 'subagent' || n.kind === 'workflow_agent') agents++;
  }
  return { workflows, agents, root: nodes.find((n) => n.parentId === null) };
}

function card(term) {
  const t = T();
  const isSel = term.id === selected;
  const own = [...waits.values()].filter((w) => w.terminalId === term.id);
  const pick = el(
    'button',
    {
      type: 'button',
      class: 'pick',
      k: `pick-${term.id}`,
      'aria-current': isSel ? 'true' : null,
      'aria-label': t.showFlow(`${term.name} (${term.project})`),
      on: { click: () => choose(term.id) },
    },
    el('span', { class: 'name', text: term.name }),
    el('span', { class: 'proj', text: term.project }),
  );
  if (COMPACT.has(term.state) && own.length === 0) {
    return el(
      'li',
      { class: `card compact${isSel ? ' sel' : ''}` },
      el(
        'div',
        { class: 'row1' },
        el('span', { class: `dot ${term.state}`, 'aria-hidden': 'true' }),
        pick,
        el('span', { class: 'when', text: t.stateAgo(stateName(term.state), ago(term.sinceMs)) }),
      ),
    );
  }
  const item = el(
    'li',
    { class: `card${isSel ? ' sel' : ''}${own.length > 0 || term.state === 'waits_in_terminal' ? ' has-ask' : ''}` },
    el('div', { class: 'row1' }, pick, el('span', { class: `pill ${term.state}`, text: stateName(term.state) })),
  );
  if (own.length > 0) {
    for (const wait of own) item.append(waitElement(wait));
    return item;
  }
  if (term.state === 'waits_in_terminal') {
    item.append(el('div', { class: 'ask' }, el('div', { class: 'ask-box' }, el('p', { class: 'ask-title', text: t.inTerminal }), attachRow(term))));
    return item;
  }
  const stats = flowStats(term.id);
  const what = stats.workflows + stats.agents > 0 ? t.flowSummary(stats.workflows, stats.agents) : (term.lastLine ?? '');
  const since = term.state === 'working' ? t.since(ago(stats.root?.startedMs ?? term.sinceMs)) : t.ago(ago(term.sinceMs));
  item.append(el('p', { class: 'line', text: what ? `${what}, ${since}` : since }));
  return item;
}

function renderList() {
  const t = T();
  const list = $('terminals');
  const all = ordered();
  // Wait blocks whose wait closed are dropped; the others are reused (they keep what you typed).
  for (const id of waitEls.keys()) if (!waits.has(id)) waitEls.delete(id);
  list.replaceChildren(...all.map(card));
  const empty = $('list-empty');
  const showEmpty = all.length === 0 && (conn === 'live' || conn === 'connecting') && health !== 'starting' && health !== 'no_claude';
  empty.hidden = !showEmpty;
  list.hidden = all.length === 0;
  list.parentElement.hidden = all.length === 0 && !showEmpty && !compare.hasCards();
  if (showEmpty) {
    $('list-empty-title').textContent = t.emptyTitle;
    $('list-empty-text').textContent = can.open ? t.emptyText : t.emptyTextNoOpen;
    const code = $('list-empty-code');
    code.hidden = false;
    code.textContent = 'claude';
  }
}

function nodeState(n) {
  const fn = T().node[n.state] ?? T().node.unknown;
  if (n.state === 'working') return fn(n.startedMs === null ? '' : span(Date.now() - n.startedMs));
  if (n.state === 'done' || n.state === 'failed') return fn(n.startedMs !== null && n.endedMs !== null ? span(n.endedMs - n.startedMs) : '');
  return fn();
}

function eventRow(time, markClass, live, ...body) {
  return el(
    'li',
    { class: 'ev' },
    el('span', { class: 'ev-time', text: time }),
    el('span', { class: 'ev-mark', 'aria-hidden': 'true' }, el('span', { class: `${markClass}${live ? ' live' : ''}` })),
    el('div', { class: 'ev-body' }, ...body),
  );
}

function renderDetail() {
  const t = T();
  const body = $('detail-body');
  const term = selected === null ? undefined : terminals.get(selected);
  if (term === undefined) {
    body.replaceChildren(el('h2', { id: 'detail-title', class: 'sr', text: t.terminals }), el('p', { class: 'det-empty', text: terminals.size === 0 ? t.noTerminalsDetail : t.pickOne }));
    return;
  }
  const head = el(
    'div',
    { class: 'det-head' },
    el('h2', { id: 'detail-title', text: term.name }),
    el('span', { class: 'proj', text: t.branch(term.project, term.branch) }),
    el('span', { class: `pill ${term.state}`, text: stateName(term.state) }),
  );
  const parts = [head];
  if (term.lastLine) parts.push(el('p', { class: 'det-line' }, `${t.lastLine} `, el('b', { text: term.lastLine })));

  const nodes = flows.get(term.id) ?? [];
  const root = nodes.find((n) => n.parentId === null);
  if (root === undefined) parts.push(el('p', { class: 'det-empty', text: t.noFlow }));
  else {
    const children = new Map();
    for (const n of nodes) {
      if (n.parentId === null) continue;
      if (!children.has(n.parentId)) children.set(n.parentId, []);
      children.get(n.parentId).push(n);
    }
    const byStart = (a, b) => (a.startedMs ?? 0) - (b.startedMs ?? 0);
    const timeline = el('ol', { class: 'tl' });
    timeline.append(eventRow(root.startedMs === null ? '' : clock(root.startedMs), 'n-start', false, el('p', { class: 'ev-title', text: t.started })));
    for (const n of (children.get(root.id) ?? []).sort(byStart)) {
      const time = n.startedMs === null ? '' : clock(n.startedMs);
      const live = n.state === 'working';
      if (n.kind === 'workflow') {
        const kids = el('ul', { class: 'kids' });
        const walk = (parentId, depth) => {
          for (const k of (children.get(parentId) ?? []).sort(byStart)) {
            kids.append(
              el(
                'li',
                { class: `kid${depth > 0 ? ' nested' : ''}` },
                el('span', { class: 'kid-name', text: k.label }),
                el('span', { class: `kid-state s-${k.state}`, text: nodeState(k) }),
                k.lastLine ? el('span', { class: 'kid-text', text: k.lastLine }) : null,
              ),
            );
            walk(k.id, depth + 1);
          }
        };
        walk(n.id, 0);
        const count = kids.children.length;
        timeline.append(
          eventRow(
            time,
            `n-${n.state}`,
            live,
            el('p', { class: 'ev-title' }, el('span', { class: 'kind', text: `${t.workflow} ` }), n.label),
            el('p', { class: 'ev-text', text: n.state === 'working' ? t.agentsInParallel(count) : nodeState(n) }),
            count > 0 ? kids : null,
          ),
        );
      } else {
        timeline.append(
          eventRow(
            time,
            `n-${n.state}`,
            live,
            el('p', { class: 'ev-title' }, el('span', { class: 'kind', text: `${t.subagent}: ` }), n.label),
            el('p', { class: 'ev-text', text: [nodeState(n), n.lastLine].filter(Boolean).join('. ') }),
          ),
        );
      }
    }
    timeline.append(eventRow(clock(Date.now()), 'n-now', false, el('p', { class: 'ev-now', text: t.nowState(stateName(term.state)) })));
    parts.push(timeline);
  }
  if (term.state !== 'stopped' && term.state !== 'waits_in_terminal') parts.push(el('div', { class: 'det-foot' }, el('p', { text: t.attachHint }), attachRow(term)));
  body.replaceChildren(...parts);
}

function render() {
  keepingFocus(() => {
    applyStatic();
    renderSummary();
    renderBanner();
    renderLanes();
    renderList();
    renderDetail();
    compare.render();
  });
}

function choose(id) {
  selected = id;
  render();
  // On a phone the flow is below the list: take the reader there.
  if (window.matchMedia(NARROW).matches) {
    const detail = $('detail');
    detail.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    detail.focus({ preventScroll: true });
  }
}

function pickDefault() {
  if (selected !== null && terminals.has(selected)) return;
  // The busiest working terminal, else one with a flow, else the first in the list.
  const working = ordered().filter((t) => t.state === 'working');
  const busiest = working.sort((a, b) => (flows.get(b.id)?.length ?? 0) - (flows.get(a.id)?.length ?? 0))[0];
  selected = busiest?.id ?? [...flows.keys()][0] ?? ordered()[0]?.id ?? null;
}

// ---------------------------------------------------------------------------------------------------------------
// Open a terminal

const dialog = $('open-dialog');
const openForm = $('open-form');

async function loadFolders() {
  try {
    const response = await get('/api/folders');
    if (response.ok) folders = (await response.json()).folders ?? [];
  } catch {
    folders = [];
  }
}

function fillDialog() {
  const t = T();
  const intro = $('open-intro');
  const usable = demo || can.open;
  intro.replaceChildren();
  if (demo) intro.append(t.openDemo);
  else if (can.open) intro.append(t.openIntro);
  else intro.append(t.openOff, ' ', el('code', { text: t.openOffCmd }));
  $('open-fields').hidden = !usable;
  $('open-submit').hidden = !usable;
  $('open-cancel').textContent = usable ? t.cancel : t.close;
  $('open-error').hidden = true;
  const select = $('open-folder');
  const current = select.value;
  select.replaceChildren(...folders.map((f) => el('option', { value: f.id, text: f.name })));
  if (current) select.value = current;
}

$('open-btn').addEventListener('click', async () => {
  if (demo || can.open) await loadFolders();
  fillDialog();
  dialog.showModal();
  const first = demo || can.open ? openForm.querySelector('select, input, textarea') : $('open-cancel');
  first?.focus();
});
$('open-cancel').addEventListener('click', () => dialog.close());

openForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const t = T();
  if (!openForm.checkValidity()) {
    openForm.reportValidity();
    return;
  }
  const form = new FormData(openForm);
  const payload = { folderId: String(form.get('folderId') ?? ''), name: String(form.get('name') ?? '').trim(), task: String(form.get('task') ?? '').trim() };
  const sub = String(form.get('subfolder') ?? '').trim();
  if (sub) payload.subfolder = sub;
  if (demo) {
    const folder = folders.find((f) => f.id === payload.folderId)?.name ?? '';
    dialog.close();
    openForm.reset();
    return say(t.demoOpened(payload.name, sub ? `${folder}/${sub}` : folder));
  }
  const submit = $('open-submit');
  submit.disabled = true;
  const result = await send('/api/terminals', payload);
  submit.disabled = false;
  if (result.ok) {
    dialog.close();
    openForm.reset();
    return say(t.opened(payload.name));
  }
  const error = $('open-error');
  error.hidden = false;
  error.textContent = result.status === 0 ? t.openFailed : (result.body.message ?? t.openFailed);
});

// ---------------------------------------------------------------------------------------------------------------
// Compare view (web/compare.js)

const compare = createCompare({ el, $, button, lang: () => lang, csrf: () => csrf, get, send, say, span, render, keepingFocus });

// ---------------------------------------------------------------------------------------------------------------
// Language and theme

$('lang').addEventListener('change', (event) => {
  lang = event.target.value === 'es' ? 'es' : 'en';
  save('atalaya-lang', lang);
  waitEls.clear();
  render();
  if (dialog.open) fillDialog();
});

$('theme').addEventListener('click', () => {
  theme = theme === 'dark' ? 'light' : 'dark';
  save('atalaya-theme', theme);
  applyStatic();
});

// ---------------------------------------------------------------------------------------------------------------
// Live data

function load(snapshot) {
  demo = snapshot.demo;
  health = snapshot.health;
  terminals.clear();
  for (const t of snapshot.terminals) terminals.set(t.id, t);
  flows.clear();
  for (const [id, nodes] of Object.entries(snapshot.flows ?? {})) flows.set(id, nodes);
  lanes.clear();
  for (const [id, segments] of Object.entries(snapshot.history ?? {})) lanes.set(id, [...segments]);
  waits.clear();
  for (const wait of snapshot.waits ?? []) waits.set(wait.id, wait);
  if ((snapshot.can?.answer ?? false) !== can.answer) waitEls.clear();
  can = snapshot.can ?? can;
  if (snapshot.compare) compare.setSummary(snapshot.compare);
  pickDefault();
  render();
}

let events = null;
let downTimer = 0;

function live() {
  clearTimeout(downTimer);
  if (conn !== 'live') {
    conn = 'live';
    render();
  }
}

function listen() {
  events?.close();
  // An EventSource cannot set headers: the token goes in the query (it only travels to this same server).
  events = new EventSource(`/api/events?csrf=${encodeURIComponent(csrf)}`);
  events.addEventListener('open', live);
  events.addEventListener('snapshot', (e) => {
    conn = 'live';
    load(JSON.parse(e.data));
  });
  events.addEventListener('terminal', (e) => {
    const change = JSON.parse(e.data);
    if (change.removed) {
      terminals.delete(change.id);
      flows.delete(change.id);
      lanes.delete(change.id);
    } else {
      const before = terminals.get(change.id);
      terminals.set(change.id, { ...before, ...change.changes });
      const state = change.changes.state;
      if (state !== undefined && state !== before?.state) {
        const lane = lanes.get(change.id) ?? [];
        lane.push({ state, fromMs: change.changes.sinceMs ?? Date.now() });
        lanes.set(change.id, lane);
      }
    }
    pickDefault();
    render();
  });
  events.addEventListener('health', (e) => {
    health = JSON.parse(e.data).health;
    render();
  });
  events.addEventListener('wait', (e) => {
    const wait = JSON.parse(e.data);
    waits.set(wait.id, wait);
    render();
  });
  events.addEventListener('wait_closed', (e) => {
    const closed = JSON.parse(e.data);
    waits.delete(closed.id);
    if (closed.outcome === 'terminal' && !answered.has(closed.id) && !demo) say(T().answeredInTerminal);
    answered.delete(closed.id);
    render();
  });
  events.addEventListener('compare', (e) => {
    compare.setSummary(JSON.parse(e.data));
  });
  events.addEventListener('flow', (e) => {
    const change = JSON.parse(e.data);
    if (change.removed || change.nodes.length === 0) flows.delete(change.id);
    else flows.set(change.id, change.nodes);
    render();
  });
  events.addEventListener('shutdown', () => {
    events.close();
    conn = 'stopped';
    render();
  });
  events.addEventListener('error', () => {
    if (conn === 'stopped') return;
    if (events.readyState === EventSource.CLOSED) {
      // The server said no (a restart forgets every session) or is gone: find out which.
      void recheck();
      return;
    }
    if (conn !== 'reconnecting' && conn !== 'down') {
      conn = 'reconnecting';
      render();
      clearTimeout(downTimer);
      downTimer = setTimeout(() => {
        if (conn === 'reconnecting') {
          conn = 'down';
          render();
        }
      }, 15_000);
    }
  });
}

async function recheck() {
  try {
    const response = await get('/api/session');
    if (response.status === 401 || response.status === 403) {
      conn = 'nosession';
      render();
      return;
    }
    listen();
  } catch {
    conn = 'down';
    render();
    setTimeout(() => void recheck(), 5000);
  }
}

async function enter() {
  const match = /^#k=([A-Za-z0-9_-]+)$/.exec(location.hash);
  if (match) {
    // The key leaves the address bar right away.
    history.replaceState(null, '', location.pathname);
    const response = await fetch('/api/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: match[1] }),
    });
    if (!response.ok) {
      conn = 'usedlink';
      return render();
    }
    saveCsrf((await response.json()).csrf);
  } else {
    // Same tab, no link: the token is the one kept from the key exchange. A new tab has none and needs the link.
    const response = csrf === '' ? null : await get('/api/session');
    if (response === null || !response.ok) {
      conn = 'nosession';
      return render();
    }
  }
  const state = await get('/api/state');
  if (!state.ok) {
    conn = 'nosession';
    return render();
  }
  conn = 'live';
  load(await state.json());
  listen();
}

function start() {
  render();
  enter().catch(() => {
    conn = 'down';
    render();
    setTimeout(start, 5000);
  });
}

// Times and lanes move without any event.
setInterval(render, 15_000);
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
  if (readSaved('atalaya-theme') !== null) return;
  theme = e.matches ? 'dark' : 'light';
  applyStatic();
});
window.addEventListener('resize', () => renderLanes());
start();
