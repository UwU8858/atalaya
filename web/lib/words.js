// @ts-check
// The "?" button: what the four words of the page mean (terminal, agent, flow, lanes of the day), in a small dialog.
import { $ } from './dom.js';

const dialog = /** @type {HTMLDialogElement} */ ($('words-dialog'));
$('words-btn').addEventListener('click', () => dialog.showModal());
$('words-close').addEventListener('click', () => dialog.close());
