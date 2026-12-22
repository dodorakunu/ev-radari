// Lightweight zero-dependency HTML DOM parser for Node.js tests.
// Supports querySelector / querySelectorAll (tag, #id, .class, [attr], [attr="val"], descendant & comma selectors).

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'
]);

function decodeEntities(str = '') {
  return String(str)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&sup2;/gi, '²')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

class MiniNode {
  constructor(tag, attrs = {}, parent = null) {
    this.tagName = tag ? tag.toLowerCase() : '#text';
    this.attrs = attrs;
    this.parent = parent;
    this.children = [];
    this.rawText = '';
    this.innerHTML = '';
  }

  getAttribute(name) {
    const key = name.toLowerCase();
    return Object.prototype.hasOwnProperty.call(this.attrs, key) ? this.attrs[key] : null;
  }

  get textContent() {
    if (this.tagName === '#text') return this.rawText;
    return this.children.map((c) => c.textContent).join('');
  }

  querySelectorAll(selectorList) {
    const selectors = selectorList.split(',').map((s) => s.trim()).filter(Boolean);
    const out = [];
    const seen = new Set();

    const walk = (node) => {
      for (const child of node.children) {
        if (child.tagName !== '#text') {
          for (const sel of selectors) {
            if (!seen.has(child) && matchesComplexSelector(child, sel)) {
              seen.add(child);
              out.push(child);
              break;
            }
          }
          walk(child);
        }
      }
    };
    walk(this);
    return out;
  }

  querySelector(selectorList) {
    return this.querySelectorAll(selectorList)[0] || null;
  }
}

function matchesSimpleSelector(node, simple) {
  if (!node || node.tagName === '#text') return false;
  let rest = simple;

  // Attribute selectors [attr] or [attr="val"]
  const attrMatches = [...rest.matchAll(/\[([^\]=]+)(?:=["']?([^\]"']+)["']?)?\]/g)];
  for (const m of attrMatches) {
    const val = node.getAttribute(m[1].trim());
    if (val === null) return false;
    if (m[2] !== undefined && val !== m[2]) return false;
    rest = rest.replace(m[0], '');
  }

  // Split tag, #id, .class tokens
  const tokens = rest.match(/([#.]?[a-zA-Z0-9_-]+)/g) || [];
  for (const tok of tokens) {
    if (tok.startsWith('#')) {
      if (node.getAttribute('id') !== tok.slice(1)) return false;
    } else if (tok.startsWith('.')) {
      const classes = (node.getAttribute('class') || '').split(/\s+/).filter(Boolean);
      if (!classes.includes(tok.slice(1))) return false;
    } else {
      if (node.tagName !== tok.toLowerCase()) return false;
    }
  }
  return true;
}

function matchesComplexSelector(node, selector) {
  const parts = selector.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return false;
  if (!matchesSimpleSelector(node, parts[parts.length - 1])) return false;

  let cur = node.parent;
  for (let i = parts.length - 2; i >= 0; i--) {
    let found = false;
    while (cur && cur.tagName !== '#root') {
      if (matchesSimpleSelector(cur, parts[i])) {
        found = true;
        cur = cur.parent;
        break;
      }
      cur = cur.parent;
    }
    if (!found) return false;
  }
  return true;
}

function parseAttrs(attrStr = '') {
  const attrs = {};
  const re = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(attrStr)) !== null) {
    const key = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? '';
    attrs[key] = decodeEntities(val);
  }
  return attrs;
}

function buildInnerHtml(node) {
  if (node.tagName === '#text') return node.rawText;
  return node.children
    .map((c) => {
      if (c.tagName === '#text') return c.rawText;
      if (c.tagName === 'br') return '<br>';
      const inner = buildInnerHtml(c);
      return `<${c.tagName}>${inner}</${c.tagName}>`;
    })
    .join('');
}

export class MiniDOMParser {
  parseFromString(html = '') {
    const root = new MiniNode('#root');
    const stack = [root];
    const tokenRe = /<!--[\s\S]*?-->|<\/([a-zA-Z0-9]+)\s*>|<([a-zA-Z0-9]+)([^>]*?)(\/?)>|([^<]+)/g;

    let match;
    while ((match = tokenRe.exec(html)) !== null) {
      const parent = stack[stack.length - 1];
      if (match[1]) {
        // Closing tag
        const closeTag = match[1].toLowerCase();
        for (let i = stack.length - 1; i >= 1; i--) {
          if (stack[i].tagName === closeTag) {
            stack.length = i;
            break;
          }
        }
      } else if (match[2]) {
        // Opening tag
        const tag = match[2].toLowerCase();
        const attrs = parseAttrs(match[3] || '');
        const selfClosing = Boolean(match[4]) || VOID_TAGS.has(tag);
        const el = new MiniNode(tag, attrs, parent);
        parent.children.push(el);
        if (!selfClosing) {
          stack.push(el);
        }
      } else if (match[5]) {
        const txt = new MiniNode('#text', {}, parent);
        txt.rawText = decodeEntities(match[5]);
        parent.children.push(txt);
      }
    }

    const populateInner = (node) => {
      for (const c of node.children) {
        if (c.tagName !== '#text') {
          populateInner(c);
          c.innerHTML = buildInnerHtml(c);
        }
      }
    };
    populateInner(root);

    root.body = root.querySelector('body') || root;
    return root;
  }
}
