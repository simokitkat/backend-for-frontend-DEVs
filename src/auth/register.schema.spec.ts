import { registerSchema } from './register.schema.js';

const accepts = (password: string) =>
  registerSchema.safeParse({ email: 'user@example.com', password }).success;

describe('registerSchema', () => {
  it('trims and lowercases the email', () => {
    const result = registerSchema.parse({
      email: '  User@Example.COM ',
      password: 'abc12345',
    });

    expect(result.email).toBe('user@example.com');
  });
});

describe('password length', () => {
  it('rejects 7 or less characters', () => {
    expect(accepts('abcd123')).toBe(false);
  });

  it('accepts 8 characters', () => {
    expect(accepts('abcd1234')).toBe(true);
  });

  it('accepts 20 characters', () => {
    expect(accepts('abcdefghij1234567890')).toBe(true);
  });

  it('rejects 21 or more characters', () => {
    expect(accepts('abcdefghij1234567890abcdefghij1234567890')).toBe(false);
  });
});

describe('password content', () => {
  it('rejects a password without a letter', () => {
    expect(accepts('12345678')).toBe(false);
  });

  it('rejects a password without a digit', () => {
    expect(accepts('abcdefghijklmnop')).toBe(false);
  });

  it('accepts a letter from another alphabet', () => {
    expect(accepts('пароль12')).toBe(true);
  });

  it('keeps the spaces around the password', () => {
    const password = ' passw0rd ';

    const result = registerSchema.parse({
      email: 'user@example.com',
      password,
    });

    expect(result.password).toBe(password);
  });
});
