/** `idempotencyKey`: Resend-Kopfzeile gegen doppelten Versand; `signal`: Frist oder Abbruch des Aufrufers (Spec Monatsbericht §2.2). */
export type SendMail = (msg: { to: string; subject: string; text: string; idempotencyKey?: string; signal?: AbortSignal }) => Promise<void>;
