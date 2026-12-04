// keep-this recording toolbar. Injected into every page of the recording browser.
// Talks to the CLI through window.__keepThisRecorder (a Playwright binding); the CLI
// owns all recording state, so it survives navigations and reloads.
(() => {
  if (window.top !== window || window.__keepThisToolbar) return;
  Object.defineProperty(window, '__keepThisToolbar', { value: true });

  const send = (type, data = {}) => window.__keepThisRecorder({ type, ...data });

  // ------------------------------------------------------------------ element description
  const TESTID_ATTRS = ['data-testid', 'data-test-id', 'data-test', 'data-cy', 'data-qa'];
  const GENERATED_ID = /\d{3,}|^:r|^[a-f0-9-]{16,}$|^(ember|react|mui|radix|headlessui)/i;
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();

  function implicitRole(el) {
    const t = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    switch (t) {
      case 'a': return el.hasAttribute('href') ? 'link' : null;
      case 'button': return 'button';
      case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': return 'heading';
      case 'img': return el.getAttribute('alt') === '' ? 'presentation' : 'img';
      case 'nav': return 'navigation';
      case 'main': return 'main';
      case 'aside': return 'complementary';
      case 'dialog': return 'dialog';
      case 'ul': case 'ol': return 'list';
      case 'li': return 'listitem';
      case 'select': return el.multiple ? 'listbox' : 'combobox';
      case 'textarea': return 'textbox';
      case 'section': return el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby') ? 'region' : null;
      case 'form': return el.hasAttribute('aria-label') ? 'form' : null;
      case 'input':
        if (['button', 'submit', 'reset'].includes(type)) return 'button';
        if (type === 'checkbox') return 'checkbox';
        if (type === 'radio') return 'radio';
        if (type === 'search') return 'searchbox';
        if (type === 'range') return 'slider';
        if (['text', 'email', 'tel', 'url', 'password', 'number'].includes(type)) return 'textbox';
        return null;
      default: return null;
    }
  }
  const NAME_FROM_CONTENT = new Set(['button', 'link', 'heading', 'tab', 'menuitem', 'option', 'cell', 'checkbox', 'radio', 'switch', 'treeitem']);

  function accName(el, role) {
    const label = el.getAttribute('aria-label');
    if (label) return clean(label);
    const by = el.getAttribute('aria-labelledby');
    if (by) {
      const txt = by.split(/\s+/).map((id) => document.getElementById(id)?.textContent || '').join(' ');
      if (clean(txt)) return clean(txt);
    }
    if (el.tagName === 'IMG') return clean(el.getAttribute('alt'));
    if (el.labels && el.labels.length) return clean(el.labels[0].textContent);
    if (role && NAME_FROM_CONTENT.has(role)) return clean(el.textContent);
    if (el.tagName === 'INPUT' && ['button', 'submit', 'reset'].includes(el.type)) return clean(el.value);
    return clean(el.getAttribute('title') || el.getAttribute('placeholder'));
  }

  const TEXT_TYPES = ['text', 'search', 'email', 'url', 'tel', 'password', 'number'];
  const isTextField = (el) =>
    !!el && el.nodeType === 1 &&
    (el.tagName === 'TEXTAREA' || el.isContentEditable ||
      (el.tagName === 'INPUT' && TEXT_TYPES.includes((el.getAttribute('type') || 'text').toLowerCase())));

  function cssPath(el) {
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== document.documentElement) {
      const tag = node.tagName.toLowerCase();
      if (node.id && !GENERATED_ID.test(node.id)) { parts.unshift(`#${CSS.escape(node.id)}`); break; }
      const tid = TESTID_ATTRS.find((a) => node.hasAttribute(a));
      if (tid && node !== el) { parts.unshift(`[${tid}=${JSON.stringify(node.getAttribute(tid))}]`); break; }
      let seg = tag;
      const parent = node.parentElement;
      if (parent) {
        const same = Array.from(parent.children).filter((c) => c.tagName === node.tagName);
        if (same.length > 1) seg += `:nth-of-type(${same.indexOf(node) + 1})`;
      }
      parts.unshift(seg);
      node = parent;
    }
    return parts.join(' > ');
  }

  const ROLE_WORD = {
    heading: 'heading', button: 'button', link: 'link', region: 'section', img: 'image', textbox: 'field', searchbox: 'search field',
    combobox: 'dropdown', listbox: 'list', navigation: 'navigation', dialog: 'dialog', checkbox: 'checkbox', radio: 'option',
    tab: 'tab', menuitem: 'menu item', slider: 'slider', switch: 'switch',
  };

  function describe(el) {
    const candidates = [];
    for (const a of TESTID_ATTRS) {
      if (el.hasAttribute(a)) {
        candidates.push(a === 'data-testid' ? { by: 'testid', value: el.getAttribute(a) } : { by: 'testid', attr: a, value: el.getAttribute(a) });
        break;
      }
    }
    const role = el.getAttribute('role') || implicitRole(el);
    const name = role ? accName(el, role) : '';
    if (role && name && name.length <= 80) candidates.push({ by: 'role', role, name });
    const labelText = el.labels && el.labels.length ? clean(el.labels[0].textContent) : '';
    if (labelText && labelText.length <= 80) candidates.push({ by: 'label', value: labelText });
    const ph = el.getAttribute('placeholder');
    if (ph) candidates.push({ by: 'placeholder', value: ph });
    const text = isTextField(el) || el.tagName === 'SELECT' ? '' : clean(el.textContent);
    if (text && text.length <= 60 && !(role && name === text)) candidates.push({ by: 'text', value: text });
    if (el.id && !GENERATED_ID.test(el.id)) candidates.push({ by: 'css', value: `#${CSS.escape(el.id)}` });
    const path = cssPath(el);
    if (!candidates.some((c) => c.by === 'css' && c.value === path)) candidates.push({ by: 'css', value: path });

    let description;
    if (role && name) description = `${name.slice(0, 40)} ${ROLE_WORD[role] || role}`;
    else if (name || (text && text.length <= 40)) description = (name || text).slice(0, 40);
    else {
      const tid = candidates.find((c) => c.by === 'testid');
      description = tid ? tid.value.replace(/[-_]/g, ' ') : el.tagName.toLowerCase() + (el.classList[0] ? `.${el.classList[0]}` : '');
    }
    description = description.charAt(0).toUpperCase() + description.slice(1);
    const marker = Math.random().toString(36).slice(2, 10);
    el.setAttribute('data-keep-this-pick', marker);
    return { marker, description, candidates };
  }

  // ------------------------------------------------------------------ UI
  const host = document.createElement('keep-this-toolbar');
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
<style>
  :host { all: initial; }
  * { box-sizing: border-box; font: 13px/1.4 system-ui, -apple-system, 'Segoe UI', sans-serif; }
  .panel { position: fixed; right: 16px; bottom: 16px; width: 320px; max-width: calc(100vw - 32px); max-height: calc(100vh - 32px);
    display: flex; flex-direction: column; background: #16181d; color: #e8e8ea; border-radius: 12px;
    box-shadow: 0 10px 40px rgba(0,0,0,.35); z-index: 2147483647; overflow: hidden; border: 1px solid #2c2f36; }
  .head { display: flex; align-items: center; gap: 8px; padding: 10px 12px; background: #1d2027; cursor: default; }
  .dot { width: 9px; height: 9px; border-radius: 50%; background: #6b7280; flex: none; }
  .dot.on { background: #ef4444; box-shadow: 0 0 0 3px rgba(239,68,68,.25); animation: pulse 1.4s infinite; }
  @keyframes pulse { 50% { opacity: .45; } }
  .title { font-weight: 700; letter-spacing: .02em; }
  .status { color: #9ca3af; font-size: 12px; margin-left: auto; }
  .min { background: none; border: 0; color: #9ca3af; cursor: pointer; font-size: 16px; padding: 0 2px; }
  .body { padding: 10px 12px 12px; overflow: auto; }
  .row { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 8px; }
  button.b { background: #2a2e37; color: #e8e8ea; border: 1px solid #3a3f4a; border-radius: 7px; padding: 6px 9px; cursor: pointer; }
  button.b:hover:not(:disabled) { background: #343945; }
  button.b:disabled { opacity: .4; cursor: default; }
  button.primary { background: #2563eb; border-color: #2563eb; }
  button.primary:hover:not(:disabled) { background: #1d4ed8; }
  button.rec { background: #b91c1c; border-color: #b91c1c; }
  .hint { color: #9ca3af; font-size: 12px; margin: 2px 0 8px; }
  ol { margin: 0 0 8px; padding-left: 20px; }
  li { margin: 3px 0; }
  li.pending { color: #fbbf24; list-style: none; margin-left: -20px; }
  .targets { color: #9ca3af; font-size: 12px; margin-bottom: 8px; }
  .chip { display: inline-block; background: #23262e; border: 1px solid #333844; border-radius: 999px; padding: 1px 8px; margin: 2px 4px 0 0; color: #d1d5db; }
  form { background: #1d2027; border: 1px solid #2c2f36; border-radius: 9px; padding: 10px; margin-bottom: 8px; }
  label { display: block; color: #9ca3af; font-size: 12px; margin: 6px 0 3px; }
  select, input[type=text] { width: 100%; background: #111318; color: #e8e8ea; border: 1px solid #3a3f4a; border-radius: 6px; padding: 6px; }
  .result { border-radius: 8px; padding: 8px 10px; margin-bottom: 8px; white-space: pre-wrap; word-break: break-word; }
  .result.ok { background: #052e1a; border: 1px solid #166534; }
  .result.bad { background: #3b0d0d; border: 1px solid #7f1d1d; }
  .result.info { background: #1e293b; border: 1px solid #334155; }
  .hl { position: fixed; pointer-events: none; z-index: 2147483646; border: 2px solid #3b82f6; background: rgba(59,130,246,.12); border-radius: 3px; display: none; }
  .tip { position: fixed; pointer-events: none; z-index: 2147483647; background: #111318; color: #e8e8ea; padding: 4px 8px; border-radius: 6px; font-size: 12px; display: none; max-width: 360px; }
  .collapsed .body { display: none; }
</style>
<div class="hl"></div><div class="tip"></div>
<div class="panel">
  <div class="head"><span class="dot"></span><span class="title">keep-this</span><span class="status"></span><button class="min" title="Minimise">–</button></div>
  <div class="body"></div>
</div>`;
  const $ = (s) => root.querySelector(s);
  const panel = $('.panel'), body = $('.body'), hl = $('.hl'), tip = $('.tip');

  const mount = () => { if (!host.isConnected) document.documentElement.appendChild(host); };
  if (document.documentElement) mount();
  document.addEventListener('DOMContentLoaded', mount);
  // Some apps replace the whole document body; keep the toolbar attached.
  new MutationObserver(mount).observe(document, { childList: true, subtree: false });

  $('.min').addEventListener('click', () => panel.classList.toggle('collapsed'));

  let state = { recording: false, steps: [], targets: [], pending: null, lastAction: null };
  let view = 'main'; // main | checkpoint | pin | save | name-target | saving | result
  let viewData = {};
  let picking = null; // { resolve, cur, stack }

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const isOwn = (e) => e.composedPath().includes(host);

  function targetOptions(selected) {
    const opts = state.targets.map((t) => `<option value="${esc(t.key)}" ${t.key === selected ? 'selected' : ''}>${esc(t.description)}</option>`);
    opts.push('<option value="__pick">Pick on the page…</option>');
    return opts.join('');
  }

  function render() {
    $('.dot').classList.toggle('on', state.recording);
    $('.status').textContent = picking ? 'picking…' : state.recording ? `recording · ${state.steps.length} step${state.steps.length === 1 ? '' : 's'}` : 'idle';
    let html = '';
    if (view === 'main') {
      html += `<div class="row">
        ${state.recording ? '<button class="b" data-a="stop">■ Stop</button>' : '<button class="b rec" data-a="start">● Record</button>'}
        <button class="b" data-a="identify" ${state.recording ? '' : 'disabled'}>Identify element</button>
        <button class="b" data-a="undo" ${state.steps.length || state.pending ? '' : 'disabled'}>Undo</button>
      </div>
      <div class="row">
        <button class="b" data-a="checkpoint" ${state.recording ? '' : 'disabled'}>✓ Add checkpoint</button>
        <button class="b" data-a="pin" ${state.recording ? '' : 'disabled'}>⌖ Pin a condition</button>
      </div>`;
      if (!state.recording && !state.steps.length) {
        html += `<div class="hint">Press <b>Record</b>. The page reloads with fresh storage so the replay starts from the same place. Then use the site normally: clicks and scrolling are captured.</div>`;
      } else if (state.recording && !state.steps.length) {
        html += `<div class="hint">Recording. Identify anything you'll want to talk about later <b>while it's on screen</b> (e.g. an intro that disappears), then interact.</div>`;
      }
      if (state.steps.length || state.pending) {
        html += '<ol>' + state.steps.map((s) => `<li>${esc(s)}</li>`).join('') + (state.pending ? `<li class="pending">⏳ ${esc(state.pending)}</li>` : '') + '</ol>';
      }
      if (state.targets.length) html += `<div class="targets">Identified: ${state.targets.map((t) => `<span class="chip">${esc(t.description)}</span>`).join('')}</div>`;
      html += `<div class="row"><button class="b primary" data-a="save" ${state.steps.length ? '' : 'disabled'}>Save rule…</button></div>`;
    } else if (view === 'checkpoint') {
      html += `<form data-f="checkpoint"><b>Add checkpoint</b><div class="hint">Must be true at this moment, before the next action.</div>
        <label>Element</label><select name="target">${targetOptions(viewData.target)}</select>
        <label>Condition</label><select name="cond">${[['visible', 'is visible'], ['hidden', 'is hidden'], ['value', 'has value…'], ['text', 'has text…']]
          .map(([v, l]) => `<option value="${v}" ${viewData.cond === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
        ${viewData.cond === 'value' || viewData.cond === 'text' ? `<label>Exactly</label><input type="text" name="expected" value="${esc(viewData.expected ?? '')}">` : ''}
        <div class="row" style="margin:10px 0 0"><button class="b primary" type="submit">Add</button><button class="b" type="button" data-a="cancel">Cancel</button></div></form>`;
    } else if (view === 'pin') {
      const last = state.lastAction;
      html += `<form data-f="pin"><b>Pin a condition during an action</b><div class="hint">Checked on every frame while the action runs, so a brief flash is caught.</div>
        <label>Element</label><select name="target">${targetOptions(viewData.target)}</select>
        <label>Condition</label><select name="cond"><option value="hidden">must stay hidden</option><option value="visible">must stay visible</option></select>
        <label>During</label><select name="when">
          ${last ? `<option value="last">the last action: ${esc(last)}</option>` : ''}
          <option value="next">the next action I perform</option></select>
        <div class="row" style="margin:10px 0 0"><button class="b primary" type="submit">Pin</button><button class="b" type="button" data-a="cancel">Cancel</button></div></form>`;
    } else if (view === 'name-target') {
      html += `<form data-f="name-target"><b>Name this element</b>
        <label>How should the rule refer to it?</label><input type="text" name="description" value="${esc(viewData.description)}">
        <div class="row" style="margin:10px 0 0"><button class="b primary" type="submit">Add</button><button class="b" type="button" data-a="cancel">Cancel</button></div></form>`;
    } else if (view === 'save') {
      html += `<form data-f="save"><b>Save this behavior</b>
        <label>Name the behavior you're approving</label><input type="text" name="name" placeholder="e.g. The entrance plays once per visit" value="${esc(viewData.name || '')}">
        ${viewData.exists ? `<div class="hint" style="color:#fbbf24">A rule with this name exists. Saving replaces it.</div>` : ''}
        <div class="hint">keep-this replays the recording in a fresh browser first. It's saved only if it passes.</div>
        <div class="row" style="margin:10px 0 0"><button class="b primary" type="submit">${viewData.exists ? 'Verify & replace' : 'Verify & save'}</button><button class="b" type="button" data-a="cancel">Cancel</button></div></form>`;
    } else if (view === 'saving') {
      html += `<div class="result info">Replaying in a fresh browser…</div>`;
    } else if (view === 'result') {
      const r = viewData;
      html += `<div class="result ${r.ok ? 'ok' : 'bad'}">${esc(r.message)}</div>
        <div class="row">${r.ok ? '<button class="b" data-a="done">Done</button>' : '<button class="b" data-a="cancel">Back to recording</button>'}</div>`;
    }
    body.innerHTML = html;
    const input = body.querySelector('input[type=text]');
    if (input) { input.focus(); input.select(); }
  }

  async function refresh(next) {
    if (next) state = next;
    else try { state = await send('state'); } catch {}
    render();
  }

  // ------------------------------------------------------------------ picking
  function pick() {
    return new Promise((resolve) => {
      picking = { resolve, cur: null, stack: [] };
      panel.style.opacity = '0.55';
      render();
      showTip('Hover an element and click it. ↑ / ↓ selects parent / child. Esc cancels.', 20, 20);
    });
  }
  function endPick(el) {
    const p = picking;
    picking = null;
    hl.style.display = 'none';
    tip.style.display = 'none';
    panel.style.opacity = '';
    p.resolve(el);
  }
  function showTip(text, x, y) {
    tip.textContent = text;
    tip.style.display = 'block';
    tip.style.left = Math.min(x, innerWidth - 370) + 'px';
    tip.style.top = Math.max(4, y) + 'px';
  }
  function highlight(el) {
    if (!el) return;
    const r = el.getBoundingClientRect();
    Object.assign(hl.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    const tid = TESTID_ATTRS.map((a) => el.getAttribute(a)).find(Boolean);
    const role = el.getAttribute('role') || implicitRole(el);
    const name = role ? accName(el, role) : '';
    const label = `${el.tagName.toLowerCase()}${tid ? ` [${tid}]` : ''}${role ? ` · ${role}` : ''}${name ? ` "${name.slice(0, 30)}"` : ''}   ↑ parent ↓ child`;
    showTip(label, r.left, r.top > 30 ? r.top - 28 : r.bottom + 6);
  }
  const blockWhilePicking = (e) => {
    if (!picking || isOwn(e)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.type === 'click') endPick(picking.cur || e.target);
  };
  for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick', 'contextmenu'])
    addEventListener(t, blockWhilePicking, true);
  addEventListener('mousemove', (e) => {
    if (!picking || isOwn(e)) return;
    const el = e.target;
    if (el !== picking.base) { picking.base = el; picking.cur = el; picking.stack = []; highlight(el); }
  }, true);
  addEventListener('keydown', (e) => {
    if (!picking) return;
    if (e.key === 'Escape') { e.preventDefault(); endPick(null); }
    else if (e.key === 'ArrowUp' && picking.cur?.parentElement && picking.cur.parentElement !== document.documentElement) {
      e.preventDefault(); picking.stack.push(picking.cur); picking.cur = picking.cur.parentElement; highlight(picking.cur);
    } else if (e.key === 'ArrowDown' && picking.stack.length) {
      e.preventDefault(); picking.cur = picking.stack.pop(); highlight(picking.cur);
    } else if (e.key === 'Enter' && picking.cur) { e.preventDefault(); endPick(picking.cur); }
  }, true);

  async function pickTarget() {
    const el = await pick();
    if (!el) return null;
    const d = describe(el);
    view = 'name-target';
    viewData = d;
    render();
    return new Promise((resolve) => { viewData.resolve = resolve; });
  }

  // ------------------------------------------------------------------ recording
  let acc = null, timer = null, restX = scrollX, restY = scrollY;
  function isInScroller(el) {
    for (let n = el; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (/(auto|scroll)/.test(s.overflowY + s.overflowX) && (n.scrollHeight > n.clientHeight || n.scrollWidth > n.clientWidth)) return true;
    }
    return false;
  }
  // Typing is recorded as one "fill" per field, sent when you pause, leave the
  // field, or do anything else. Passwords are sent to the CLI but never written
  // to the rule; the rule reads them from an environment variable instead.
  let typing = null;
  function flushTyping() {
    if (!typing) return Promise.resolve();
    const t = typing;
    typing = null;
    clearTimeout(t.timer);
    if (!state.recording) return Promise.resolve();
    const el = t.el;
    const value = el.isContentEditable ? el.textContent : el.value;
    const secret = el.tagName === 'INPUT' && el.type === 'password';
    return send('fill', { pick: describe(el), value, secret }).then(refresh);
  }
  addEventListener('input', (e) => {
    if (!state.recording || picking || isOwn(e) || !e.isTrusted) return;
    const el = e.composedPath()[0];
    if (!isTextField(el)) return;
    if (typing && typing.el !== el) flushTyping();
    if (!typing) typing = { el, timer: null };
    clearTimeout(typing.timer);
    typing.timer = setTimeout(flushTyping, 1200);
  }, true);
  addEventListener('focusout', (e) => { if (typing && e.composedPath()[0] === typing.el) flushTyping(); }, true);
  addEventListener('change', (e) => {
    // Not limited to trusted events: some browsers/automation report a choice from
    // the native dropdown as untrusted, and the value is what matters here.
    if (!state.recording || picking || isOwn(e)) return;
    const el = e.composedPath()[0];
    if (el.tagName !== 'SELECT' || el.multiple) return;
    flushTyping();
    send('select', { pick: describe(el), value: el.value }).then(refresh);
  }, true);
  const KEYS = ['Enter', 'Escape', 'Tab'];
  addEventListener('keydown', (e) => {
    if (!state.recording || picking || isOwn(e) || !e.isTrusted || !KEYS.includes(e.key)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    flushTyping();
    flushScroll();
    const el = e.composedPath()[0];
    const inEl = el && el !== document.body && el !== document.documentElement ? el : null;
    send('press', { key: e.shiftKey && e.key === 'Tab' ? 'Shift+Tab' : e.key, pick: inEl ? describe(inEl) : null }).then(refresh);
  }, true);

  function noteScroll() {
    flushTyping();
    if (!acc) acc = { dx: 0, dy: 0, wheel: false, startX: restX, startY: restY, at: null };
    clearTimeout(timer);
    timer = setTimeout(flushScroll, 450);
  }
  async function flushScroll() {
    clearTimeout(timer);
    if (!acc) return;
    const a = acc;
    acc = null;
    const dy = Math.round(a.wheel ? a.dy : scrollY - a.startY);
    const dx = Math.round(a.wheel ? a.dx : scrollX - a.startX);
    restX = scrollX; restY = scrollY;
    if (!state.recording || (Math.abs(dy) < 1 && Math.abs(dx) < 1)) return;
    const scroll = { deltaY: dy };
    if (dx) scroll.deltaX = dx;
    if (a.at) scroll.at = a.at;
    await refresh(await send('scroll', { scroll }));
  }
  const LINE = 16;
  addEventListener('wheel', (e) => {
    if (!state.recording || picking || isOwn(e)) return;
    noteScroll();
    const k = e.deltaMode === 1 ? LINE : e.deltaMode === 2 ? innerHeight : 1;
    acc.wheel = true;
    acc.dy += e.deltaY * k;
    acc.dx += e.deltaX * k;
    acc.at = isInScroller(e.target) ? { x: Math.round(e.clientX), y: Math.round(e.clientY) } : null;
  }, { capture: true, passive: true });
  addEventListener('scroll', () => {
    if (!state.recording) { restX = scrollX; restY = scrollY; return; }
    noteScroll();
  }, { passive: true });

  addEventListener('click', async (e) => {
    if (!state.recording || picking || isOwn(e) || !e.isTrusted) return;
    const raw = e.composedPath()[0];
    // Focusing a text field or opening a dropdown isn't a step; typing and choosing are.
    if (isTextField(raw) || raw.tagName === 'SELECT' || raw.tagName === 'OPTION') return;
    flushTyping();
    await flushScroll();
    const el = e.target.closest('a,button,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],input,select,textarea,label,summary') || e.target;
    const d = describe(el);
    refresh(await send('click', { pick: d }));
  }, true);
  addEventListener('pagehide', () => { flushTyping(); flushScroll(); });

  // ------------------------------------------------------------------ controls
  body.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (!a) return;
    e.preventDefault();
    if (a === 'start') {
      view = 'main';
      await send('start');
      return; // the CLI reloads the page
    }
    flushTyping();
    await flushScroll();
    if (a === 'stop') refresh(await send('stop'));
    else if (a === 'undo') refresh(await send('undo'));
    else if (a === 'identify') {
      const t = await pickTarget();
      view = 'main';
      await refresh(t ? t.state : undefined);
    } else if (a === 'checkpoint' || a === 'pin') {
      view = a; viewData = { target: state.targets[state.targets.length - 1]?.key, cond: a === 'checkpoint' ? 'visible' : 'hidden' }; render();
    } else if (a === 'save') { view = 'save'; viewData = {}; render(); }
    else if (a === 'cancel') {
      if (view === 'name-target' && viewData.resolve) viewData.resolve(null);
      view = 'main'; render();
    } else if (a === 'done') { view = 'main'; refresh(); }
  });
  body.addEventListener('change', async (e) => {
    if (e.target.name === 'target' && e.target.value === '__pick') {
      const formView = view;
      const t = await pickTarget();
      view = formView;
      if (t) { state = t.state; viewData = { ...viewData, target: t.key, resolve: undefined, submitted: false }; }
      if (view === 'checkpoint') await inspectForCheckpoint();
      render();
    } else if (view === 'checkpoint' && (e.target.name === 'target' || e.target.name === 'cond')) {
      viewData[e.target.name] = e.target.value;
      await inspectForCheckpoint();
      render();
    } else if (view === 'save' && e.target.name === 'name') {
      viewData.name = e.target.value;
    }
  });
  // Pre-fill "has value / has text" with what the element shows right now.
  async function inspectForCheckpoint() {
    if (viewData.cond !== 'value' && viewData.cond !== 'text') return;
    if (!viewData.target || viewData.target === '__pick') return;
    const st = await send('inspect', { target: viewData.target });
    if (st && st.found) viewData.expected = viewData.cond === 'value' ? st.value ?? '' : st.text;
  }
  body.addEventListener('input', async (e) => {
    if (view === 'checkpoint' && e.target.name === 'expected') { viewData.expected = e.target.value; return; }
    if (view === 'save' && e.target.name === 'name') {
      viewData.name = e.target.value;
      const exists = await send('exists', { name: e.target.value });
      if (exists !== !!viewData.exists) { viewData.exists = exists; const pos = e.target.selectionStart; render(); const i = body.querySelector('input'); i.setSelectionRange(pos, pos); }
    }
  });
  body.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const kind = e.target.dataset.f;
    if (kind === 'name-target') {
      if (viewData.submitted) return;
      viewData.submitted = true;
      const res = await send('target', { pick: { ...viewData, resolve: undefined, description: f.get('description') || viewData.description } });
      viewData.resolve(res);
    } else if (kind === 'checkpoint') {
      if (f.get('target') === '__pick') return;
      const c = f.get('cond');
      const cond = c === 'value' || c === 'text' ? { [c]: String(f.get('expected') ?? '') } : c;
      view = 'main';
      refresh(await send('checkpoint', { target: f.get('target'), cond }));
    } else if (kind === 'pin') {
      if (f.get('target') === '__pick') return;
      view = 'main';
      refresh(await send('pin', { target: f.get('target'), cond: f.get('cond'), when: f.get('when') }));
    } else if (kind === 'save') {
      const name = clean(f.get('name'));
      if (!name) return;
      view = 'saving'; render();
      const r = await send('save', { name, overwrite: !!viewData.exists });
      view = 'result'; viewData = r; render();
      if (r.ok) state = r.state;
    }
  });

  // ------------------------------------------------------------------ history
  // The CLI keeps the trail of pages visited and decides whether a history move was Back or Forward.
  // Sent straight away, without first asking whether we're recording (the CLI ignores it
  // when not): a page left again within milliseconds must still get its visit counted.
  const loaded = (navType) => {
    flushTyping();
    flushScroll();
    // The Navigation API knows our real position in the tab's history, which settles Back vs Forward.
    const index = window.navigation && navigation.currentEntry ? navigation.currentEntry.index : null;
    send('loaded', { url: location.href, navType, index }).then(refresh);
  };
  for (const m of ['pushState', 'replaceState']) {
    const orig = history[m];
    history[m] = function (...args) {
      const r = orig.apply(this, args);
      if (m === 'pushState') loaded('navigate');
      return r;
    };
  }
  addEventListener('popstate', () => loaded('back_forward'));
  addEventListener('pageshow', (e) => { if (e.persisted) loaded('back_forward'); });

  const nav = performance.getEntriesByType('navigation')[0];
  loaded(nav ? nav.type : 'navigate');
  refresh();
})();
