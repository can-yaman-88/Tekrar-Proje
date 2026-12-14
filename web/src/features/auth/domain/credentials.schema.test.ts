import { describe, expect, it } from 'vitest';
import { emailOnSchoolDomain, expiredLinkIn, NewPasswordSchema, schoolDomainsText } from './credentials.schema';

describe('emailOnSchoolDomain', () => {
  const domains = ['ozu.edu.tr', 'ozyegin.edu.tr'];

  it('takes a school address and its subdomains, whatever the case', () => {
    expect(emailOnSchoolDomain('Ali.Veli@OZU.edu.tr', domains)).toBe(true);
    expect(emailOnSchoolDomain(' ogr@std.ozu.edu.tr ', domains)).toBe(true);
  });

  it('turns down any other address and a look-alike', () => {
    expect(emailOnSchoolDomain('kim@gmail.com', domains)).toBe(false);
    expect(emailOnSchoolDomain('kim@notozu.edu.tr', domains)).toBe(false);
    expect(emailOnSchoolDomain('kim', domains)).toBe(false);
  });

  it('takes anything when sign-up is open to all', () => {
    expect(emailOnSchoolDomain('kim@gmail.com', [])).toBe(true);
  });
});

describe('schoolDomainsText', () => {
  it('reads as a short Turkish list', () => {
    expect(schoolDomainsText(['ozu.edu.tr'])).toBe('@ozu.edu.tr');
    expect(schoolDomainsText(['a.edu', 'b.edu', 'c.edu'])).toBe('@a.edu, @b.edu ya da @c.edu');
  });
});

describe('NewPasswordSchema', () => {
  it('takes two matching passwords of 8 or more characters', () => {
    expect(NewPasswordSchema.safeParse({ password: 'uzun-sifre', repeat: 'uzun-sifre' }).success).toBe(true);
  });

  it('says so on the second box when the two differ', () => {
    const result = NewPasswordSchema.safeParse({ password: 'uzun-sifre', repeat: 'uzun-sifre!' });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['repeat']);
    expect(result.error?.issues[0]?.message).toBe('İki şifre aynı değil.');
  });

  it('turns down a short password', () => {
    expect(NewPasswordSchema.safeParse({ password: 'kisa', repeat: 'kisa' }).success).toBe(false);
  });
});

describe('expiredLinkIn', () => {
  it('spots the expired or used link Supabase sends back', () => {
    expect(expiredLinkIn('#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid')).toBe(true);
    expect(expiredLinkIn('error_code=otp_expired')).toBe(true);
  });

  it('ignores an ordinary address and a good link', () => {
    expect(expiredLinkIn('')).toBe(false);
    expect(expiredLinkIn('#access_token=abc&type=recovery')).toBe(false);
    expect(expiredLinkIn('#bolum-2')).toBe(false);
  });
});
