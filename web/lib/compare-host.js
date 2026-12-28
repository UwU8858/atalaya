// @ts-check
import { ui } from './state.js';
import { $, el, button, errorText, span, say, announce, keepingFocus } from './dom.js';
import { get, send } from './api.js';
import { render } from './render.js';
import { createCompare } from '../compare.js';

export const compare = createCompare({ el, $, button, lang: () => ui.lang, get, send, say, errorText, span, announce, render: () => render(), keepingFocus });
