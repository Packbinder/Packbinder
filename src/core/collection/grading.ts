// Grading als Merkmal am Bestand (Spec Grading §1): feste Firmenliste im Kern, je Spiel gleich; die Note ist freier Text, gerechnet wird
// damit nie. Ohne Server-Importe, die Oberfläche nutzt dieselbe Liste und dasselbe Kennzeichen.
export const GRADE_COMPANIES = ['PSA', 'BGS', 'CGC', 'SGC', 'TAG', 'ACE', 'other'] as const;
export const GRADE_LABEL_MAX = 12;
export const GRADE_CERT_MAX = 30;
export type GradeFields = { gradeCompany: string | null; gradeLabel: string | null; gradeCert: string | null };
/** Kennzeichen an der Zeile: „PSA 10“; bei `other` nur die Note. */
export const gradeBadge = (company: string, label: string): string => (company === 'other' ? label : `${company} ${label}`);
