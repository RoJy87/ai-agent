/** Вытаскивание текста из HTML без зависимостей: для web_fetch хватает грубо, но честно. */

const DROP_BLOCKS = /<(script|style|noscript|svg|iframe)[\s\S]*?<\/\1>/gi;
const BLOCK_TAGS = /<\/(p|div|li|tr|h[1-6]|section|article|br|pre|blockquote)>/gi;
const ALL_TAGS = /<[^>]+>/g;

const ENTITIES: Record<string, string> = {
  "&nbsp;": " ",
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
};

export function htmlToText(html: string): string {
  const text = html
    .replace(DROP_BLOCKS, " ")
    .replace(BLOCK_TAGS, "\n")
    .replace(ALL_TAGS, " ")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
    .replace(/&[a-z]+;|&#39;/gi, (entity) => ENTITIES[entity.toLowerCase()] ?? entity)
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/^[ \t]+|[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return text;
}

export function htmlTitle(html: string): string | null {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match ? htmlToText(match[1]).trim() || null : null;
}

/** Обрезает текст до лимита, стараясь не рвать посреди слова. */
export function truncate(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const lastBreak = Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf(" "));
  return `${(lastBreak > limit * 0.8 ? cut.slice(0, lastBreak) : cut).trimEnd()}\n... [обрезано: ${text.length} символов]`;
}
