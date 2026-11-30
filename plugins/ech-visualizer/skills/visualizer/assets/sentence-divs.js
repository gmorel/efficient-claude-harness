/* sentence-divs.js — every sentence in its own <div class="s">, so a comment on the published
 * Artifact can select exactly one sentence.
 * Inline it in any page published as an Artifact, just before </body>. viz-artifact-copy.py adds
 * it when a page lacks it. Each sentence is a block, so it starts on its own line: an inline div
 * was not selectable on its own in the Artifact comment tool.
 * Runs at load and again on anything JS renders later (panels, steps, detail views).
 * Leaves alone: code, pre, svg, buttons, form controls, and anything under data-no-split.
 */
(() => {
  const BLOCKS = 'p,li,figcaption,dd,dt,td,th,blockquote,label,.lede';
  const SKIP = 'code,pre,svg,button,select,textarea,script,style,[data-no-split]';
  const INLINE = /^(A|ABBR|B|BDI|BDO|BR|CITE|CODE|DATA|DFN|EM|I|KBD|MARK|Q|S|SAMP|SMALL|SPAN|STRONG|SUB|SUP|TIME|U|VAR|WBR|IMG)$/;
  // a sentence ends at . ! ? … (optionally closed by a quote or bracket), then space, then a capital,
  // a digit or an opening quote. "e.g. the" and "3.5" never match: lowercase or no space follows.
  const END = /([.!?…]["'”’»)\]]*)(\s+)(?=["'“‘«(]?[A-ZÀ-ÖØ-Þ0-9])/g;

  const st = document.createElement('style');
  // the comment tool picks a box only when the pointer is NOT over text:
  // a transparent layer over each sentence makes the whole sentence behave like empty box.
  // Links stay above it so they still click. Cost: drag-selecting text inside a sentence is off.
  st.textContent = 'div.s{display:block;position:relative}div.s+div.s{margin-top:.3em}' +
    'div.s::after{content:"";position:absolute;inset:0}div.s a{position:relative;z-index:1}';
  document.head.appendChild(st);

  function split(el) {
    if (el.dataset.split || el.closest(SKIP)) return;
    const kids = [...el.childNodes];
    if (!kids.length) return;
    // only prose blocks: text and inline elements. A block child means the sentences live below.
    if (kids.some(n => n.nodeType === 1 && !INLINE.test(n.tagName))) return;
    if (!el.textContent.trim()) return;
    el.dataset.split = '1';
    const groups = [[]];
    const cur = () => groups[groups.length - 1];
    const tail = () => cur().map(n => n.textContent).join('');
    const brk = () => groups.push([document.createTextNode(' ')], []);
    const START = /^["'“‘«(]?[A-ZÀ-ÖØ-Þ0-9]/;
    for (const n of kids) {
      if (n.nodeType !== 3) {
        // "…closed. <b>Six</b> of twelve": the boundary sits between a text node and an element
        const g = cur(), prev = g[g.length - 1];
        if (prev && prev.nodeType === 3 && /[.!?…]["'”’»)\]]*\s+$/.test(prev.nodeValue) && START.test(n.textContent.trim())) {
          prev.nodeValue = prev.nodeValue.replace(/\s+$/, ''); brk();
        }
        cur().push(n); continue;
      }
      let t = n.nodeValue;
      // "<b>What was done.</b> Closed three times": the boundary sits after an element
      const lead = t.match(/^\s+/);
      if (lead && cur().length && /[.!?…]["'”’»)\]]*$/.test(tail()) && START.test(t.slice(lead[0].length))) {
        brk(); t = t.slice(lead[0].length);
      }
      let last = 0, m;
      END.lastIndex = 0;
      while ((m = END.exec(t))) {
        const cut = m.index + m[1].length;
        cur().push(document.createTextNode(t.slice(last, cut)));
        brk();   // the space sits between the divs
        last = cut + m[2].length;
      }
      cur().push(document.createTextNode(t.slice(last)));
    }
    el.textContent = '';
    for (const g of groups) {
      if (g.length === 1 && g[0].nodeType === 3 && g[0].nodeValue === ' ') { el.appendChild(g[0]); continue; }
      if (!g.some(n => n.nodeType === 1 || n.nodeValue.trim())) continue;
      const d = document.createElement('div'); d.className = 's';
      g.forEach(n => d.appendChild(n)); el.appendChild(d);
    }
  }
  const run = root => root.querySelectorAll && root.querySelectorAll(BLOCKS).forEach(split);
  run(document.body);
  new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes)
    if (n.nodeType === 1 && !n.classList.contains('s')) { if (n.matches(BLOCKS)) split(n); run(n); } })
    .observe(document.body, { childList: true, subtree: true });
})();
