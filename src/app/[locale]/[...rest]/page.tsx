import { notFound } from 'next/navigation';

// Unbekannte Adressen liegen außerhalb des geschützten Bereichs: auch ohne Sitzung 404 statt Anmeldeumleitung.
export default function UnknownPage() {
  notFound();
}
