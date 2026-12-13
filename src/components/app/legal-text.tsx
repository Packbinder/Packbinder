/** Impressum und Datenschutz (Plan M5 C2): reiner Text, nie HTML; Zeilenumbrüche und Leerzeilen bleiben erhalten. */
export function LegalText({ text }: { text: string }) {
  return <div className="max-w-prose whitespace-pre-line break-words leading-relaxed">{text}</div>;
}
