import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

// Stufen der Schriftskala (globals.css): Ohne diese Angabe hielte tailwind-merge `text-small` für eine Farbe und striche die Farbe daneben.
const twMerge = extendTailwindMerge({ extend: { theme: { text: ['figure', 'title', 'section', 'body', 'small', 'note'] } } });

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
