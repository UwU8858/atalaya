// @ts-check
import { T, ui } from './state.js';
import { $, el, errorText, say } from './dom.js';
import { get, send } from './api.js';

export const dialog = $('open-dialog');
const openForm = $('open-form');

/** The same rule as the server's (src/actions/folders.ts): relative, no "..", "." or empty parts, no control characters. */
function subfolderOk(sub) {
  // eslint-disable-next-line no-control-regex
  if (sub.length > 300 || sub.startsWith('/') || sub.includes('\\') || /[\u0000-\u001f\u007f-\u009f]/.test(sub)) return false;
  const parts = sub.split('/');
  return parts.length <= 10 && parts.every((part) => part !== '' && part !== '.' && part !== '..' && part.length <= 100);
}

async function loadFolders() {
  try {
    const response = await get('/api/folders');
    if (response.ok) ui.folders = (await response.json()).folders ?? [];
  } catch {
    ui.folders = [];
  }
}

export function fillDialog() {
  const t = T();
  const intro = $('open-intro');
  const usable = ui.demo || ui.can.open;
  intro.replaceChildren();
  if (ui.demo) intro.append(t.openDemo);
  else if (ui.can.open) intro.append(t.openIntro);
  // A run that only watches says THAT is why, not that folders are missing.
  else if (!ui.can.answer) intro.append(t.openViewOnly);
  else intro.append(t.openOff, ' ', el('code', { text: t.openOffCmd }));
  $('open-fields').hidden = !usable;
  $('open-submit').hidden = !usable;
  $('open-cancel').textContent = usable ? t.cancel : t.close;
  $('open-error').hidden = true;
  const select = $('open-folder');
  const current = select.value;
  select.replaceChildren(...ui.folders.map((f) => el('option', { value: f.id, text: f.name })));
  if (current) select.value = current;
}

$('open-btn').addEventListener('click', async () => {
  if (ui.demo || ui.can.open) await loadFolders();
  fillDialog();
  dialog.showModal();
  const first = ui.demo || ui.can.open ? openForm.querySelector('select, input, textarea') : $('open-cancel');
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
  if (ui.demo) {
    // The demo refuses what a real run refuses (it must not say "a real run would start it in ../../etc").
    if (sub !== '' && !subfolderOk(sub)) {
      const error = $('open-error');
      error.hidden = false;
      error.textContent = t.errors.bad_subfolder;
      return;
    }
    const folder = ui.folders.find((f) => f.id === payload.folderId)?.name ?? '';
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
  error.textContent = errorText(result, t.openFailed);
});
