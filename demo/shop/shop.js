// Shared by the shop pages: the catalogue and the "Break the search" switch.
window.SHOP_ITEMS = [
  { id: 'brass-lamp', name: 'Brass desk lamp', price: 64, blurb: 'A heavy brass base and a shade that tilts exactly where you need it.' },
  { id: 'paper-lamp', name: 'Paper floor lamp', price: 48, blurb: 'Soft, even light from a tall paper column. Folds flat for moving day.' },
  { id: 'oak-chair', name: 'Oak reading chair', price: 120, blurb: 'Wide arms, a low seat, and room for a cup of tea on either side.' },
  { id: 'wool-rug', name: 'Wool rug', price: 90, blurb: 'Hand-loomed, warm underfoot, and forgiving of crumbs.' },
  { id: 'linen-throw', name: 'Linen throw', price: 38, blurb: 'Washed linen that gets softer every time it is used.' },
  { id: 'fig-tree', name: 'Potted fig tree', price: 55, blurb: 'Likes a bright window and being left alone.' },
  { id: 'iron-lantern', name: 'Iron lantern', price: 42, blurb: 'For the garden table, the porch, or a power cut.' },
  { id: 'walnut-shelf', name: 'Walnut shelf', price: 75, blurb: 'One long shelf, hidden brackets, no visible screws.' },
];

window.shopBroken = (() => {
  const params = new URLSearchParams(location.search);
  if (params.has('broken')) return params.get('broken') !== '0';
  return !!(window.KEEP_THIS_DEMO && window.KEEP_THIS_DEMO.search);
})();

window.mountShopControls = () => {
  const SERVER_STATE = !!window.KEEP_THIS_DEMO;
  const panel = document.createElement('div');
  panel.id = 'demo-controls';
  panel.innerHTML = `
    <label><input type="checkbox" id="break-toggle"> Break the search</label>
    <small>Off: your search is still there when you come back. On: pressing Back clears it.${SERVER_STATE ? ' Runs of <code>keep-this check</code> see this switch too.' : ''}</small>
    <small><a href="/">← First demo: the entrance</a></small>`;
  document.body.appendChild(panel);
  const toggle = panel.querySelector('#break-toggle');
  toggle.checked = window.shopBroken;
  panel.classList.toggle('broken', window.shopBroken);
  toggle.addEventListener('change', async () => {
    if (SERVER_STATE) {
      await fetch('/__demo/state', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ demo: 'search', broken: toggle.checked }) });
      location.replace(location.pathname);
    } else {
      location.replace(location.pathname + (toggle.checked ? '?broken=1' : ''));
    }
  });
};
