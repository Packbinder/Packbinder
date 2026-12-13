'use client';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

// Die fehlende Abbildung bleibt eine ruhige Fläche in derselben Form (Richtung, Regel 5).
export function ImagePlaceholder({ className }: { kind: 'card' | 'sealed'; category?: string | null; className?: string }) {
  return <span aria-hidden className={cn('block rounded-md bg-muted', className)} />;
}

/**
 * Bild eines Katalogobjekts oder Postens (Spec Bilder B3): klein in Listen (`loading="lazy"`), groß im Detail. Ohne Adresse oder
 * wenn der Server keines liefert (Bilder aus, Quelle aus, Fehlschlag), bleibt der Platzhalter. Alt-Text: Name mit Set und Nummer.
 */
export function ItemImage({ src, alt, kind, category, size = 'small', className }: { src: string | null | undefined; alt: string; kind: 'card' | 'sealed'; category?: string | null; size?: 'small' | 'medium' | 'large'; className?: string }) {
  // Der Fehlschlag gilt nur für die Adresse, an der er auftrat; eine neue Adresse (etwa ein eigenes Foto) wird wieder geladen.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const ref = useRef<HTMLImageElement>(null);
  // Ein Fehler vor der Hydrierung löst kein `onError` mehr aus; dann zeigt `complete` ohne Breite den Fehlschlag.
  useEffect(() => { const img = ref.current; if (src && img?.complete && img.naturalWidth === 0) setFailedSrc(src); }, [src]);
  // `medium`: Zeilen des Bestands (Richtung, Regel 5), 56 px breit im Verhältnis 5 zu 7.
  const box = size === 'large' ? 'aspect-[5/7] w-full max-w-sm' : 'item-image-list';
  if (!src || failedSrc === src) return <ImagePlaceholder kind={kind} category={category} className={cn(box, className)} />;
  // eslint-disable-next-line @next/next/no-img-element -- eigene Kopie hinter Sitzung; next/image würde sie erneut verarbeiten
  return <img ref={ref} src={src} alt={alt} loading={size === 'large' ? 'eager' : 'lazy'} decoding="async" onError={() => setFailedSrc(src)} className={cn(box, 'rounded-md bg-muted object-contain', className)} />;
}

/** Kleines Bild in Listen; mit Bild öffnet ein Klick das große Bild (Detail, Spec Bilder B3). */
export function ItemThumb({ small, large, alt, kind, category, size = 'small' }: { small: string | null | undefined; large?: string | null; alt: string; kind: 'card' | 'sealed'; category?: string | null; size?: 'small' | 'medium' }) {
  const t = useTranslations('common');
  if (!small || !large) return <ItemImage src={small} alt={alt} kind={kind} category={category} size={size} />;
  return (
    <Dialog>
      <DialogTrigger className="shrink-0 rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring" aria-label={t('showImage', { name: alt })}>
        <ItemImage src={small} alt="" kind={kind} category={category} size={size} />
      </DialogTrigger>
      <DialogContent closeLabel={t('close')}>
        <DialogHeader><DialogTitle>{alt}</DialogTitle></DialogHeader>
        <ItemImage src={large} alt={alt} kind={kind} category={category} size="large" className="mx-auto" />
      </DialogContent>
    </Dialog>
  );
}

/** Nennung der Bildquellen klein in der Fußzeile, wie `PriceFooter` (Spec Bilder B2). */
export function ImageFooter({ notes }: { notes: string[] }) {
  if (!notes.length) return null;
  return <p className="mt-2 text-note text-muted-foreground">{notes.join(' · ').split(/(https:\/\/[^\s]+)/g).map((part, index) => part.startsWith('https://') ? <a key={index} href={part} className="underline underline-offset-4">{part}</a> : part)}</p>;
}
