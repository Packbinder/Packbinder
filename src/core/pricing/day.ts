/** Kalendertage JJJJ-MM-TT in derselben Zeitzone; ein Formatierer je Berechnung vieler Tage. */
export function calendarDays(timezone = 'Europe/Berlin'): (now: Date) => string {
  const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
  return now => {
    const parts = formatter.formatToParts(now);
    return ['year', 'month', 'day'].map(type => parts.find(p => p.type === type)!.value).join('-');
  };
}
/** Kalendertag JJJJ-MM-TT in der Zeitzone der Instanz. */
export function calendarDay(now: Date, timezone = 'Europe/Berlin'): string {
  return calendarDays(timezone)(now);
}
