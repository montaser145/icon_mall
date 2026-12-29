import { betterAuth } from 'better-auth';
import { phoneNumber, twoFactor } from 'better-auth/plugins';
import { z } from 'zod';
import type pg from 'pg';

export const settings = z.strictObject({
  origin: z.url().refine((s) => {
    const url = new URL(s);
    return (
      url.origin === s &&
      (url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))
    );
  }),
  secret: z
    .string()
    .min(32)
    .refine((v) => new Set(v).size >= 12),
});
export type Settings = z.infer<typeof settings>;
export const phone = z.string().regex(/^05[0-9]{8}$/);
export const password = z.string().min(12).max(128);
export const code = z.string().regex(/^\d{6}$/);
export type Sender = (message: { phoneNumber: string; code: string }) => Promise<void>;
export function identity(pool: pg.Pool, config: Settings, send?: Sender) {
  const { origin, secret } = settings.parse(config);
  return betterAuth({
    appName: 'ICON AI',
    baseURL: origin,
    secret,
    database: pool,
    trustedOrigins: [origin],
    telemetry: { enabled: false },
    logger: { disabled: true },
    emailAndPassword: {
      enabled: true,
      autoSignIn: false,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 600,
      sendResetPassword: async ({ user, token }) => {
        const {
          rows: [recipient],
        } = await pool.query(
          'select "phoneNumber" as phone from "user" u join principal p on u.id=p.id where u.id=$1 and p.active',
          [user.id],
        );
        if (send && recipient) await send({ phoneNumber: recipient.phone, code: token });
      },
    },
    session: { expiresIn: 8 * 3600, disableSessionRefresh: true, cookieCache: { enabled: false } },
    advanced: {
      database: { generateId: 'uuid' },
      useSecureCookies: origin.startsWith('https:'),
      cookiePrefix: 'icon',
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax' },
    },
    plugins: [
      phoneNumber({
        phoneNumberValidator: (p) => phone.safeParse(p).success,
        expiresIn: 300,
        allowedAttempts: 3,
        sendOTP: async (message) => {
          if (!send) throw new Error('SMS provider not configured');
          await send(message);
        },
      }),
      twoFactor({ issuer: 'ICON AI', twoFactorCookieMaxAge: 300 }),
    ],
  });
}
