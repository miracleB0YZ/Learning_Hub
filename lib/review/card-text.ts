/** A card's text for one-line lists: no Markdown marks and no file names. */
export function cardText(markdown: string, max = Infinity): string {
  const s = markdown
    // Escaped characters step aside, so they aren't taken for formatting.
    .replace(/\\([!-/:-@[-`{-~])/g, (_, c: string) => String.fromCharCode(0xe100 + c.charCodeAt(0)))
    .replace(/!\[([^\]]*)\]\(media:[^)]*\.([a-z0-9]+)\)/g, (_, alt: string, ext: string) => {
      const kind = /^(?:mp3|wav|ogg|flac|m4a|weba)$/.test(ext) ? "audio" : /^(?:mp4|webm)$/.test(ext) ? "video" : "picture";
      return ` [${kind === "picture" && alt ? `picture: ${alt}` : kind}] `;
    })
    .replace(/\[([^\[\]]*)\]\([^)\s]*\)/g, "$1")
    .replace(/(\*{1,3}|~~)\u2060?(?=\S)(.+?)(?<=\S)\1/g, "$2")
    .replace(/^((?: *(?:[-*]|\d+\.) )* *)#{1,6} /gm, "$1")
    .replace(/^> ?|^\|(?: --- \|)+$/gm, "")
    .replace(/\u2060/g, "")
    .replace(/[\ue121-\ue17e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xe100))
    .replace(/\s+/g, " ")
    .trim();
  return s.length > max ? `${s.slice(0, max).toWellFormed().replace(/\ufffd$/, "")}…` : s;
}
