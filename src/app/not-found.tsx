// Adressen ohne Sprachpräfix, die der Proxy nicht umleitet (etwa unbekannte Dateien). Ohne Text, damit keine Sprache nötig ist.
export default function NotFound() {
  return <html lang="en"><body><main><h1>404</h1></main></body></html>;
}
