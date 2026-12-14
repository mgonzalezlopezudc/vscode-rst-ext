const vscode = acquireVsCodeApi();
const article = document.querySelector('article');
const statusBox = document.querySelector('#status');
const details = document.querySelector('details');

// Docutils emits bare TeX in tt/pre. Sphinx wraps TeX in delimiters and
// may add sibling elements for equation numbers and permalinks.
function renderMath(fragment) {
    for (const element of fragment.querySelectorAll('span.math, div.math, tt.math, pre.math')) {
        const displayMode = element.matches('div, pre');
        for (const node of Array.from(element.childNodes)) {
            if (node.nodeType !== Node.TEXT_NODE) continue;
            let tex = node.textContent.trim();
            if (!tex) continue;
            if (tex.startsWith('\\(') && tex.endsWith('\\)') ||
                tex.startsWith('\\[') && tex.endsWith('\\]')) {
                tex = tex.slice(2, -2).trim();
            } else if (!element.matches('tt, pre') && !tex.startsWith('\\begin{')) {
                continue;
            }
            const result = document.createElement('span');
            try {
                katex.render(tex, result, { displayMode, trust: false });
                node.replaceWith(result);
            } catch (error) {
                // Keep the original source visible if a command is unsupported.
                element.title = error.message;
                element.classList.add('math-error');
            }
        }
    }
}

window.addEventListener('message', ({ data }) => {
    statusBox.textContent = data.status || data.error || '';
    statusBox.classList.toggle('error', Boolean(data.error));
    if (data.status) return;
    details.hidden = !data.warnings;
    details.querySelector('pre').textContent = data.warnings || '';
    if (data.error) return;

    const fragment = DOMPurify.sanitize(data.html, {
        USE_PROFILES: { html: true, mathMl: true },
        RETURN_DOM_FRAGMENT: true,
        FORBID_TAGS: ['style', 'form', 'input', 'button'],
        FORBID_ATTR: ['style', 'srcset']
    });
    for (const img of fragment.querySelectorAll('img[src]')) {
        const src = img.getAttribute('src');
        if (!/^data:image\//i.test(src)) {
            try { img.src = new URL(src, data.base).href; }
            catch { img.removeAttribute('src'); }
        }
    }
    for (const link of fragment.querySelectorAll('a[href]')) {
        if (!/^(#|https?:|mailto:)/i.test(link.getAttribute('href'))) link.removeAttribute('href');
    }
    renderMath(fragment);
    const y = window.scrollY;
    article.replaceChildren(fragment);
    window.scrollTo(0, y);
});
vscode.postMessage('ready');
