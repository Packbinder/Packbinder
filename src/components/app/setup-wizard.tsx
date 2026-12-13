'use client';
import { CircleCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { RadioCard } from '@/components/ui/radio';
import { Switch } from '@/components/ui/switch';
import { Field } from './form-field';
import { FormAlert } from './form-alert';
import { CountrySelect, CurrencySelect, LanguageSelect, useCurrencyLabel, type CountryOption } from './settings-panels';
import { useAdminCall } from './admin-call';
import { useScopedAction, type ScopedAction } from './scoped-action';
import { useRouter } from '@/i18n/navigation';
import { ProfileFacts } from './profile-facts';

export type SetupGame = { id: string; name: string; kind: 'full' | 'sealed'; initial: number | null; perYear: number | null };

const stepTitles = ['stepLanguage', 'stepGames', 'stepProfile', 'stepRules', 'stepSummary'] as const;
type Step = 0 | 1 | 2 | 3 | 4;
type Profile = 'hobby' | 'collector' | 'pro';

/** Sprache nach dem Assistenten: nach dem Abschluss die gespeicherte des Admin-Kontos, nach dem Abbruch die der Seite. */
export function setupTargetLocale(opts: { cancel: boolean; language: string; locale: string }): 'de' | 'en' {
  const target = opts.cancel ? opts.locale : opts.language;
  return target === 'en' ? 'en' : 'de';
}

export { profileSize } from './profile-facts';

/** Eine Wahl im Assistenten; das Radio liegt nur für Screenreader vor, der Tastaturfokus zeigt sich als Ring am Label. */
function WizardOption({ name, value, checked, onSelect, title, children }: { name: string; value: string; checked: boolean; onSelect: () => void; title: ReactNode; children: ReactNode }) {
  return (
    <RadioCard name={name} value={value} checked={checked} onChange={onSelect} className="grid gap-1 p-5">
      <span className="font-semibold">{title}</span>
      {children}
    </RadioCard>
  );
}

/** Eine Wahl im Schritt Preisumfang. */
export function ProfileOption({ id, checked, onSelect, sizes }: { id: Profile; checked: boolean; onSelect: () => void; sizes: { initial: number; perYear: number }[] }) {
  const t = useTranslations('setup');
  return (
    <WizardOption name="setup-profile" value={id} checked={checked} onSelect={onSelect} title={t(`profile${id[0].toUpperCase()}${id.slice(1)}` as 'profileHobby')}>
      <ProfileFacts profile={id} sizes={sizes} />
    </WizardOption>
  );
}

/** Beschriftung links, Schalter rechts: Name und kleiner Hinweis. */
function SwitchLabel({ htmlFor, title, hint }: { htmlFor: string; title: ReactNode; hint: ReactNode }) {
  return <label htmlFor={htmlFor} className="grid gap-0.5"><span className="font-normal">{title}</span><span className="text-note text-muted-foreground">{hint}</span></label>;
}

/** Zurück und Weiter unter einem Schritt. */
function StepNav({ back }: { back: () => void }) {
  const t = useTranslations('setup');
  return (
    <div className="flex justify-between">
      <Button type="button" variant="outline" onClick={back}>{t('back')}</Button>
      <Button type="submit">{t('next')}</Button>
    </div>
  );
}

/** Eine Zeile der Zusammenfassung. */
function SummaryRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{label}</dt><dd className="font-normal">{children}</dd></div>;
}

/**
 * Einrichtungs-Assistent (Plan Preise T3.2, Spec §6): Sprache und Land → Spiele → Preisumfang (mit erwarteter Größe) →
 * Registrierung und Bestätigungsregel → Zusammenfassung. „Einrichten“ schließt `completeSetupAction` ab,
 * „Mit Standards fortfahren“ bricht mit `cancel` ab; `SETUP_DONE` (paralleler Abschluss) leitet zur Übersicht.
 */
export function SetupWizard({ locale, games, countries, currencyChoices, mailReady = false, action }: {
  locale: string; games: SetupGame[]; countries: CountryOption[]; currencyChoices: string[][]; mailReady?: boolean; action: ScopedAction<[FormData], { completedAt: string }>;
}) {
  const t = useTranslations('setup');
  const router = useRouter();
  const complete = useScopedAction(action);
  const { run, pending, failure } = useAdminCall();
  const [step, setStep] = useState<Step>(0);
  // „Weiter“ liegt unten; der neue Schritt beginnt oben.
  useEffect(() => { window.scrollTo(0, 0); }, [step]);
  // Schritt 1: Sprache, Land und Währung des Admin-Kontos (Spec Preise §7.7); ohne eigene Wahl folgt die Währung dem Land (USA → USD).
  const [language, setLanguage] = useState(locale);
  const [country, setCountry] = useState('DE');
  const [currency, setCurrency] = useState<string | null>(null); const currencyLabel = useCurrencyLabel();
  const preset = country === 'US' && currencyChoices.some(c => c.join(',') === 'USD') ? 'USD' : 'EUR';
  const currencies = currency ?? preset;
  // Schritt 2: eingeschaltete Spiele, Standard: keines.
  const [enabled, setEnabled] = useState<Set<string>>(new Set());
  // Schritt 3: Preisumfang (Standard: Hobby, Spec §2); Schritt 4: Registrierung zu, 14 Tage, 5 Posten (Standards).
  const [profile, setProfile] = useState<Profile>('hobby');
  // Bilder (Spec Bilder B2): Vorauswahl „keine Bilder“ (ADR 0001, PL 3.11).
  const [images, setImages] = useState(false);
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const [minAgeDays, setMinAgeDays] = useState('14');
  const [minEntries, setMinEntries] = useState('5');

  const selectedSizes = games.filter(g => enabled.has(g.id) && g.initial !== null && g.perYear !== null) as { id: string; initial: number; perYear: number }[];

  function toggleGame(id: string) {
    setEnabled(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }
  function buildForm(cancel: boolean): FormData {
    if (cancel) { const f = new FormData(); f.append('cancel', '1'); return f; }
    const form = new FormData();
    form.append('language', language);
    form.append('country', country);
    form.append('currencies', currencies);
    enabled.forEach(g => form.append('games', g));
    form.append('profile', profile);
    form.append('registrationOpen', String(registrationOpen));
    form.append('images', String(images));
    form.append('confirmMinAgeDays', minAgeDays);
    form.append('confirmMinEntries', minEntries);
    return form;
  }
  /** Fehlercode `SETUP_DONE` (paralleler Abschluss) wie Erfolg behandeln: weiter zur Übersicht. */
  async function finish(cancel: boolean) {
    await run(async () => {
      const result = await complete(buildForm(cancel));
      if (!result.ok && result.code === 'SETUP_DONE') return { ok: true, data: { completedAt: '' } };
      return result;
    }, () => { router.refresh(); router.replace('/', { locale: setupTargetLocale({ cancel, language, locale }) }); });
  }

  return (
    <div className="grid gap-6">
      {/* Fortschritt: fünf Schritte, per Knopf und Tastatur erreichbar. */}
      <ol className="flex flex-wrap gap-2" aria-label={t('stepsAria')}>
        {stepTitles.map((title, i) => (
          <li key={title} className={i <= step ? 'flex items-center gap-1.5 rounded-full bg-primary px-3 py-1 text-small font-normal text-primary-foreground' : 'flex items-center gap-1.5 rounded-full bg-accent px-3 py-1 text-small text-accent-foreground'}>
            <span aria-hidden>{i + 1}</span>{t(title)}
            {i < step && <CircleCheck aria-hidden className="size-3.5" />}
          </li>
        ))}
      </ol>
      <Card className="p-5">
        <FormAlert code={failure} />
        {step === 0 && (
          <form className="grid gap-4" onSubmit={() => setStep(1)}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="setup-language" label={t('language')} hint={t('languageHint')}>
                <LanguageSelect id="setup-language" defaultValue={language} onChange={e => setLanguage(e.target.value)} />
              </Field>
              <Field id="setup-country" label={t('country')} hint={t('countryHint')}>
                <CountrySelect id="setup-country" defaultValue={country} options={countries} onChange={e => setCountry(e.target.value)} />
              </Field>
            </div>
            <Field id="setup-currency" label={t('currency')} hint={t(currencyChoices.length > 1 ? 'currencyHint' : 'currencyHintEur')}>
              <CurrencySelect key={currencies} id="setup-currency" choices={currencyChoices} defaultValue={currencies} onChange={e => setCurrency(e.target.value)} />
            </Field>
            <div className="flex justify-end">
              <Button type="submit">{t('next')}</Button>
            </div>
          </form>
        )}
        {step === 1 && (
          <form className="grid gap-4" onSubmit={() => setStep(2)}>
            <fieldset className="grid gap-2">
              <legend className="text-small font-normal">{t('gamesLead')}</legend>
              <ul className="grid gap-2">
                {games.map(game => (
                  <li key={game.id} className="flex items-center justify-between gap-3 border-b border-border/40 py-3">
                    <SwitchLabel htmlFor={`game-${game.id}`} title={game.name} hint={t(game.kind === 'sealed' ? 'sealedNote' : 'fullNote')} />
                    <Switch id={`game-${game.id}`} checked={enabled.has(game.id)} onCheckedChange={() => toggleGame(game.id)} />
                  </li>
                ))}
              </ul>
              <p className="text-note text-muted-foreground">{t('gamesNote')}</p>
            </fieldset>
            <StepNav back={() => setStep(0)} />
          </form>
        )}
        {step === 2 && (
          <form className="grid gap-4" onSubmit={() => setStep(3)}>
            <fieldset className="grid gap-2">
              <legend className="text-small font-normal">{t('profileLead')}</legend>
              {(['hobby', 'collector', 'pro'] as const).map(id => (
                <ProfileOption key={id} id={id} checked={profile === id} onSelect={() => setProfile(id)} sizes={selectedSizes} />
              ))}
            </fieldset>
            <fieldset className="grid gap-2">
              <legend className="text-small font-normal">{t('imagesLead')}</legend>
              {([false, true] as const).map(on => (
                <WizardOption key={String(on)} name="setup-images" value={String(on)} checked={images === on} onSelect={() => setImages(on)} title={t(on ? 'imagesOn' : 'imagesOff')}>
                  <span className="text-note text-muted-foreground">{t(on ? 'imagesOnHint' : 'imagesOffHint')}</span>
                </WizardOption>
              ))}
            </fieldset>
            <StepNav back={() => setStep(1)} />
          </form>
        )}
        {step === 3 && (
          <form className="grid gap-4" onSubmit={() => setStep(4)}>
            <div className="flex items-center justify-between gap-3">
              <SwitchLabel htmlFor="setup-registration" title={t('registration')} hint={t(mailReady ? 'registrationHint' : 'registrationMailRequired')} />
              <Switch id="setup-registration" disabled={!mailReady} checked={registrationOpen} onCheckedChange={setRegistrationOpen} />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="setup-min-age" label={t('ruleAge')} hint={t('ruleAgeHint')}>
                <Input id="setup-min-age" type="number" inputMode="numeric" min={0} max={100000} required value={minAgeDays} onChange={e => setMinAgeDays(e.target.value)} />
              </Field>
              <Field id="setup-min-entries" label={t('ruleEntries')} hint={t('ruleEntriesHint')}>
                <Input id="setup-min-entries" type="number" inputMode="numeric" min={0} max={100000} required value={minEntries} onChange={e => setMinEntries(e.target.value)} />
              </Field>
            </div>
            <StepNav back={() => setStep(2)} />
          </form>
        )}
        {step === 4 && (
          <div className="grid gap-4">
            {/* Zusammenfassung aller Wahlen, ehe der Admin bestätigt. */}
            <dl className="grid gap-2 text-small">
              <SummaryRow label={t('language')}>{t(language === 'de' ? 'languageDe' : 'languageEn')}</SummaryRow>
              <SummaryRow label={t('country')}>{countries.find(c => c.code === country)?.name ?? country}</SummaryRow>
              <SummaryRow label={t('currency')}>{currencyLabel(currencies.split(','))}</SummaryRow>
              <SummaryRow label={t('games')}>{enabled.size ? [...enabled].map(id => games.find(g => g.id === id)?.name ?? id).join(', ') : t('noGames')}</SummaryRow>
              <SummaryRow label={t('profile')}>{t(`profile${profile[0].toUpperCase()}${profile.slice(1)}` as 'profileHobby')}</SummaryRow>
              <SummaryRow label={t('images')}>{images ? t('imagesShortOn') : t('imagesShortOff')}</SummaryRow>
              <SummaryRow label={t('registration')}>{registrationOpen ? t('open') : t('closed')}</SummaryRow>
              <SummaryRow label={t('rule')}>{t('ruleSummary', { days: Number(minAgeDays || 0), entries: Number(minEntries || 0) })}</SummaryRow>
            </dl>
            <p className="text-small text-muted-foreground">{t('summaryNote')}</p>
            <p className="text-small text-muted-foreground">{t('backupNote')}</p>
            <div className="flex flex-wrap justify-between gap-3">
              <Button type="button" variant="outline" onClick={() => setStep(3)}>{t('back')}</Button>
              <div className="flex flex-wrap gap-3">
                <Button type="button" variant="outline" disabled={pending} onClick={() => void finish(true)}>{t('continueStandards')}</Button>
                <Button type="button" disabled={pending} onClick={() => void finish(false)}>{t('finish')}</Button>
              </div>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
