'use client';
import { Check, ChevronDown, Search } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { normalizeSearch } from '@/core/catalog/normalize';
import { cn } from '@/lib/utils';
import { fieldClass } from './input';
import { NativeSelect } from './native-select';
import { Popover, PopoverContent, PopoverTrigger } from './popover';

export type SearchOption = { value: string; label: string; /** weitere Suchbegriffe, etwa der Set-Code */ keywords?: string };
/** `count`: Ansage der Trefferzahl, `{count}` steht für die Zahl (Texte kommen fertig übersetzt, auch aus Server-Komponenten). */
export type SearchSelectTexts = { search: string; empty: string; count: string };

/** Einträge, die zur Suche passen: Name oder Suchbegriffe an beliebiger Stelle, ohne Groß-/Kleinschreibung und Akzente; feste Einträge immer zuerst. */
export function searchOptions(pinned: SearchOption[], options: SearchOption[], query: string): SearchOption[] {
  const needle = normalizeSearch(query.trim());
  if (!needle) return [...pinned, ...options];
  return [...pinned, ...options.filter(o => normalizeSearch(`${o.label} ${o.keywords ?? ''}`).includes(needle))];
}

const noSubscribe = () => () => {};
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
// Tab im Suchfeld: das Popover liegt am Ende der Seite, also weiter zum Feld vor bzw. nach dem Knopf in der Reihenfolge der Seite.
function focusBeside(from: HTMLElement, back: boolean) {
  const all = [...document.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(e => !e.closest('[data-radix-popper-content-wrapper]'));
  all[all.indexOf(from) + (back ? -1 : 1)]?.focus();
}

/**
 * Auswahl mit Suchfeld für lange Listen (Set-Filter, Spec TCG-27 §2a), Muster WAI-ARIA „Combobox mit Listbox“. Vor der Hydrierung ein
 * natives `<select>` mit demselben Namen und denselben Optionen, danach Knopf und Popover; der Wert geht über ein verstecktes Feld ins
 * Formular. Wählen schickt nichts ab. `pinned` bleibt bei jeder Suche oben (etwa „Alle Sets“, „Ohne Set“).
 */
export function SearchSelect({ id, labelId, name, pinned, options, defaultValue, texts, className }: {
  /** `labelId`: ID der sichtbaren Beschriftung; der Knopf heißt „<Beschriftung> <gewählter Eintrag>“. */ id: string; labelId: string; name: string; pinned: SearchOption[]; options: SearchOption[]; defaultValue: string; texts: SearchSelectTexts; className?: string;
}) {
  const client = useSyncExternalStore(noSubscribe, () => true, () => false);
  const [value, setValue] = useState(defaultValue);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const base = useId();
  const trigger = useRef<HTMLButtonElement>(null); const leave = useRef<'next' | 'back' | null>(null);
  const shown = useMemo(() => searchOptions(pinned, options, query), [pinned, options, query]);
  useEffect(() => { if (open) document.getElementById(`${base}-o${active}`)?.scrollIntoView({ block: 'nearest' }); }, [open, active, base]);
  const all = [...pinned, ...options];
  if (!client) {
    return <NativeSelect id={id} name={name} defaultValue={defaultValue} className={className}>{all.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</NativeSelect>;
  }
  const selected = all.find(o => o.value === value) ?? all[0];
  const listId = `${base}-list`; const optionId = (i: number) => `${base}-o${i}`;
  const toggle = (next: boolean) => {
    setOpen(next);
    if (next) { setQuery(''); setActive(Math.max(0, searchOptions(pinned, options, '').findIndex(o => o.value === value))); }
  };
  const choose = (option: SearchOption | undefined) => { if (!option) return; setValue(option.value); setOpen(false); };
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); setActive(i => Math.min(shown.length - 1, i + 1)); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActive(i => Math.max(0, i - 1)); }
    else if (event.key === 'Home') { event.preventDefault(); setActive(0); }
    else if (event.key === 'End') { event.preventDefault(); setActive(shown.length - 1); }
    // Enter wählt und schickt das Formular nicht ab (Spec §2a); Tab verlässt das Feld ohne Änderung.
    else if (event.key === 'Enter') { event.preventDefault(); choose(shown[active]); }
    else if (event.key === 'Tab') { event.preventDefault(); leave.current = event.shiftKey ? 'back' : 'next'; setOpen(false); }
  };
  return (
    <>
      <input type="hidden" name={name} value={value} />
      <Popover open={open} onOpenChange={toggle}>
        <PopoverTrigger asChild>
          <button ref={trigger} id={id} type="button" aria-haspopup="listbox" aria-expanded={open} aria-labelledby={`${labelId} ${base}-value`}
            onKeyDown={event => { if (event.key === 'ArrowDown' && !open) { event.preventDefault(); toggle(true); } }}
            className={cn(fieldClass, 'relative flex items-center pr-9 text-left', className)}>
            <span id={`${base}-value`} className="truncate">{selected?.label}</span>
            <ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] min-w-64 gap-1 p-1.5 text-small"
          onCloseAutoFocus={event => { if (!leave.current || !trigger.current) return; event.preventDefault(); focusBeside(trigger.current, leave.current === 'back'); leave.current = null; }}>
          <div className="relative">
            <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input id={`${base}-q`} type="search" role="combobox" aria-expanded="true" aria-controls={listId} aria-autocomplete="list" aria-label={texts.search}
              aria-activedescendant={shown.length ? optionId(active) : undefined} autoComplete="off" enterKeyHint="search" value={query} placeholder={texts.search}
              onChange={event => { setQuery(event.target.value); setActive(0); }} onKeyDown={onKey} className={cn(fieldClass, 'pl-9')} />
          </div>
          <ul id={listId} role="listbox" aria-label={texts.search} className="max-h-[min(60dvh,22rem)] overflow-y-auto overscroll-contain">
            {shown.map((option, i) => (
              <li key={option.value} id={optionId(i)} role="option" aria-selected={option.value === value}
                onMouseDown={event => event.preventDefault()} onClick={() => choose(option)} onMouseMove={() => setActive(i)}
                className={cn('flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 pointer-coarse:min-h-[44px]', i === active && 'bg-accent text-accent-foreground')}>
                <Check aria-hidden className={cn('size-4 shrink-0', option.value !== value && 'invisible')} />
                <span className="wrap-anywhere">{option.label}</span>
              </li>
            ))}
          </ul>
          {shown.length === pinned.length && query.trim() && <p className="px-2.5 py-2 text-muted-foreground">{texts.empty}</p>}
          <p aria-live="polite" className="sr-only">{texts.count.replace('{count}', String(shown.length - pinned.length))}</p>
        </PopoverContent>
      </Popover>
    </>
  );
}
