import type { MetadataRoute } from 'next';

// Für alle Instanzen: Anmelde- und Rechtsseiten gehören nicht in Suchmaschinen (TCG-1).
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: '*', disallow: '/' } };
}
