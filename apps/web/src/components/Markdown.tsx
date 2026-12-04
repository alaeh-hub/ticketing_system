import { useMemo, type MouseEvent } from "react";
import { useNavigate } from "react-router-dom";
import { Marked } from "marked";
import DOMPurify from "dompurify";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import python from "highlight.js/lib/languages/python";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";

hljs.registerLanguage("bash", bash);
hljs.registerLanguage("sh", bash);
hljs.registerLanguage("css", css);
hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("js", javascript);
hljs.registerLanguage("json", json);
hljs.registerLanguage("python", python);
hljs.registerLanguage("sql", sql);
hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("ts", typescript);
hljs.registerLanguage("tsx", typescript);
hljs.registerLanguage("html", xml);
hljs.registerLanguage("xml", xml);

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const marked = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    code({ text, lang }) {
      const language = lang && hljs.getLanguage(lang) ? lang : null;
      const body = language ? hljs.highlight(text, { language }).value : escapeHtml(text);
      return `<pre><code class="hljs${language ? ` language-${language}` : ""}">${body}</code></pre>`;
    },
  },
});

DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A" && node.getAttribute("href")?.startsWith("http")) {
    node.setAttribute("target", "_blank");
    node.setAttribute("rel", "noopener noreferrer");
  }
});

const KEY_RE = /\b([A-Z][A-Z0-9]{1,9}-\d+)\b/g;
const MENTION_RE = /(^|[^\w@])@([a-z0-9._-]{2,40})\b/gi;

/** Turn ticket keys and @mentions in plain text nodes into links and highlights. Code and links are left alone. */
function decorate(html: string): string {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  const root = doc.body.firstElementChild!;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!(n.parentElement?.closest("code, pre, a"))) nodes.push(n as Text);
  }
  for (const node of nodes) {
    const text = node.data;
    if (!KEY_RE.test(text) && !MENTION_RE.test(text)) continue;
    KEY_RE.lastIndex = 0;
    MENTION_RE.lastIndex = 0;
    const out = escapeHtml(text)
      .replace(KEY_RE, '<a href="/t/$1" data-ticket="$1">$1</a>')
      .replace(MENTION_RE, '$1<span class="mention">@$2</span>');
    const span = doc.createElement("span");
    span.innerHTML = out;
    node.replaceWith(...span.childNodes);
  }
  return root.innerHTML;
}

export function renderMarkdown(src: string): string {
  const raw = marked.parse(src, { async: false }) as string;
  return decorate(DOMPurify.sanitize(raw));
}

export function Markdown({ source, className = "" }: { source: string; className?: string }) {
  const navigate = useNavigate();
  const html = useMemo(() => renderMarkdown(source), [source]);

  function onClick(e: MouseEvent<HTMLDivElement>) {
    const a = (e.target as HTMLElement).closest<HTMLAnchorElement>("a[data-ticket]");
    if (!a || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    navigate(`/t/${a.dataset.ticket}`);
  }

  // The HTML is sanitized by DOMPurify above, so injecting it is safe.
  // eslint-disable-next-line react/no-danger
  return <div className={`markdown ${className}`} onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />;
}
