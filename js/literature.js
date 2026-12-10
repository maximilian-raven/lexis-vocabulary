// Passages from public-domain classics in which a word appears (verbatim, with source).
let PASS = {};
let WORKS = {};

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const KIND = { novel: 'Novel', drama: 'Play', poetry: 'Poetry', essay: 'Non-fiction', speech: 'Speech' };

export function initLiterature(data) {
  PASS = data || {};
  WORKS = PASS._meta?.works || {};
}

export const passagesOf = (id) => PASS[id] || [];

function quoteHTML(p) {
  const [a, b] = p.a || [0, 0];
  const body = `${esc(p.t.slice(0, a))}<mark>${esc(p.t.slice(a, b))}</mark>${esc(p.t.slice(b))}`.replace(/\n/g, '<br>');
  return body;
}

/** The panel shown beside (desktop) or below (phone) a word. */
export function literatureHTML(w) {
  const list = passagesOf(w.id);
  const head = `<h3 class="lit-title">In literature and history</h3>`;
  if (!PASS._meta) return `${head}<p class="muted small">Passages are loading or not available offline yet.</p>`;
  if (!list.length)
    return `${head}<p class="muted small">None of the classic texts in Lexis’s library uses “${esc(w.word)}”. Many words at this level became common only in the twentieth century.</p>`;
  return `${head}${list
    .map((p) => {
      const wk = WORKS[p.w] || {};
      const plain = p.t.replace(/\n/g, ' ').replace(/^… | …$/g, '');
      return `<figure class="quote k-${esc(wk.kind || '')}">
        <span class="q-kind">${KIND[wk.kind] || ''}</span>
        <blockquote class="${p.t.includes('\n') ? 'verse' : ''}">${quoteHTML(p)}</blockquote>
        <figcaption><span class="q-author">${esc(wk.author)}</span>, <cite>${esc(p.vt || wk.title)}</cite> (${esc(p.y || wk.year)})${p.s ? `, spoken by ${esc(p.s)}` : ''}</figcaption>
        <p class="q-note">${esc(wk.note)}</p>
        <div class="q-actions">
          <button class="btn quiet small" type="button" data-speak="${esc(plain)}">Listen</button>
          ${wk.gutenberg ? `<a class="small" href="https://www.gutenberg.org/ebooks/${Number(wk.gutenberg)}" target="_blank" rel="noopener">Read the full text</a>` : ''}
        </div>
      </figure>`;
    })
    .join('')}
    <p class="credit">Verbatim from public-domain editions at Project Gutenberg. “Listen” uses your device’s voice.</p>`;
}
