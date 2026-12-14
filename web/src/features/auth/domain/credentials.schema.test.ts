import { describe, expect, it } from 'vitest';
import { emailOnSchoolDomain, schoolDomainsText } from './credentials.schema';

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
