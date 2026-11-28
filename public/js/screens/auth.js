import { get, post } from '../api.js';
import { h, swatch, COLOUR_NAMES, countdown } from '../ui.js';
import { drawPreview } from '../hexmap.js';
import { render } from '../app.js';

export default function auth(root) {
  const wrap = h('div', { class: 'auth' });
  const chart = h('div', { class: 'chart', 'aria-hidden': 'true' });
  const slip = h('section', { class: 'slip', 'aria-label': 'Sign in' }, h('span', { class: 'pin' }));
  wrap.append(chart, slip);
  root.append(wrap);
  let ctl = null;
  get('/api/public/preview').then((p) => { if (p && p.tiles.length) ctl = drawPreview(chart, p.subject, p.tiles); }).catch(() => {});

  let info = null;
  get('/api/public/info').then((i) => { info = i; }).catch(() => {});

  function loginForm() {
    slip.replaceChildren(h('span', { class: 'pin' }),
      h('h1', { class: 'wordmark' }, 'TURF'),
      h('p', { class: 'tag' }, 'Hold the map. Pass the exam.'));
    const err = h('p', { class: 'error-line', role: 'alert' });
    const user = h('input', { class: 'input', name: 'username', autocomplete: 'username', autocapitalize: 'off', spellcheck: 'false', required: true });
    const pass = h('input', { class: 'input', name: 'password', type: 'password', autocomplete: 'current-password', required: true });
    const btn = h('button', { class: 'btn primary wide', type: 'submit' }, 'Sign in');
    const form = h('form', {
      onsubmit: async (e) => {
        e.preventDefault(); err.textContent = ''; btn.disabled = true;
        try { await post('/api/auth/login', { username: user.value.trim(), password: pass.value }); render(); }
        catch (x) { err.textContent = x.message; btn.disabled = false; }
      },
    },
      h('label', { class: 'field' }, h('span', { class: 'label' }, 'Callsign'), user),
      h('label', { class: 'field' }, h('span', { class: 'label' }, 'Password'), pass),
      err, btn);
    slip.append(form,
      h('p', { class: 'hint', style: { marginTop: '16px' } }, 'New here? ',
        h('button', { class: 'linkbtn', type: 'button', onclick: signupForm }, 'Join with an invite code')));
    setTimeout(() => user.focus(), 50);
  }

  function signupForm() {
    const subjects = info?.subjects || [];
    const taken = new Set(info?.taken || []);
    const colours = info?.colours || [];
    let colour = colours.find((c) => !taken.has(c)) || colours[0];
    const chosen = new Set();
    slip.replaceChildren(h('span', { class: 'pin' }),
      h('h1', { class: 'wordmark', style: { fontSize: '40px' } }, 'ENLIST'),
      h('p', { class: 'tag' }, 'Invite only. Ask Elliot for a code.'));
    const err = h('p', { class: 'error-line', role: 'alert' });
    const code = h('input', { class: 'input data', name: 'invite', autocapitalize: 'characters', autocomplete: 'off', placeholder: 'XXXX-XXXX', required: true });
    const user = h('input', { class: 'input', name: 'username', autocomplete: 'username', autocapitalize: 'off', spellcheck: 'false', required: true, minlength: 3, maxlength: 20 });
    const pass = h('input', { class: 'input', name: 'password', type: 'password', autocomplete: 'new-password', required: true, minlength: 8 });
    const colourChips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Your colour' });
    const drawColours = () => colourChips.replaceChildren(...colours.map((c) => h('button', {
      type: 'button', class: 'chip', 'aria-pressed': String(c === colour), disabled: taken.has(c),
      title: taken.has(c) ? 'Taken' : COLOUR_NAMES[c], onclick: () => { colour = c; drawColours(); },
    }, swatch(c), COLOUR_NAMES[c])));
    drawColours();
    const subjChips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Your subjects' }, ...subjects.map((s) => {
      const b = h('button', { type: 'button', class: 'chip', 'aria-pressed': 'false', onclick: () => {
        if (chosen.has(s.id)) chosen.delete(s.id); else chosen.add(s.id);
        b.setAttribute('aria-pressed', String(chosen.has(s.id)));
      } }, s.short, s.examAt ? h('span', { class: 'data faint', style: { fontSize: '11px' } }, countdown(s.examAt - Date.now())) : null);
      return b;
    }));
    const btn = h('button', { class: 'btn primary wide', type: 'submit' }, 'Enlist');
    slip.append(h('form', {
      onsubmit: async (e) => {
        e.preventDefault(); err.textContent = '';
        if (!chosen.size) { err.textContent = 'Pick at least one subject you are taking.'; return; }
        btn.disabled = true;
        try {
          await post('/api/auth/signup', { invite: code.value.trim(), username: user.value.trim(), password: pass.value, colour, subjects: [...chosen] });
          render();
        } catch (x) { err.textContent = x.message; btn.disabled = false; }
      },
    },
      h('label', { class: 'field' }, h('span', { class: 'label' }, 'Invite code'), code),
      h('label', { class: 'field' }, h('span', { class: 'label' }, 'Callsign (username)'), user),
      h('label', { class: 'field' }, h('span', { class: 'label' }, 'Password, 8+ characters'), pass),
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'Your ink on the map'), colourChips),
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'Subjects you are taking'), subjChips),
      err, btn),
    h('p', { class: 'hint', style: { marginTop: '16px' } }, h('button', { class: 'linkbtn', type: 'button', onclick: loginForm }, 'I already have an account')));
    setTimeout(() => code.focus(), 50);
  }

  const wait = setInterval(() => { if (info) { clearInterval(wait); } }, 100);
  loginForm();
  return () => { clearInterval(wait); ctl?.destroy(); };
}
