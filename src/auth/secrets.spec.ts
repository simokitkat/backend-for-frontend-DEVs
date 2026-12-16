import {
  generateOtp,
  generateToken,
  hashOtp,
  hashToken,
  verifyOtp,
} from './secrets.js';

describe('generateOtp', () => {
  it('checks that the generated Otp is 6 digit long', () => {
    for (let i = 0; i < 2000; i++) {
      expect(generateOtp()).toMatch(/^\d{6}$/);
    }
  });
});

describe('hashOtp', () => {
  it('check if otp matches when using same arguments to create it', () => {
    expect(hashOtp('test-key', 'attempt-1', '483920')).toBe(
      hashOtp('test-key', 'attempt-1', '483920'),
    );
  });

  it("check if otp don't match when using same arguments to create them", () => {
    expect(hashOtp('test-key', 'attempt-1', '483920')).not.toBe(
      hashOtp('test-key', 'attempt-2', '483920'),
    );
  });

  it('check if otp length is 64 chars', () => {
    expect(hashOtp('test-key', 'attempt-1', '483920')).toMatch(
      /^[0-9a-f]{64}$/,
    );
  });
});

describe('verifyOtp', () => {
  const stored = hashOtp('test-key', 'attempt-1', '483920');

  it('accepts the right code for the right attempt', () => {
    expect(verifyOtp('test-key', 'attempt-1', '483920', stored)).toBe(true);
  });

  it('rejects a wrong code', () => {
    expect(verifyOtp('test-key', 'attempt-1', '483921', stored)).toBe(false);
  });

  it('rejects the right code under a different attempt id', () => {
    expect(verifyOtp('test-key', 'attempt-2', '483920', stored)).toBe(false);
  });

  it('rejects a too-short code without crashing', () => {
    expect(verifyOtp('test-key', 'attempt-1', '1', stored)).toBe(false);
  });
});

describe('generateToken', () => {
  it('makes 43 URL-safe characters', () => {
    // base64url uses only A–Z, a–z, 0–9, - and _; 32 bytes always give 43 of them
    expect(generateToken()).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('makes a different token every time', () => {
    expect(generateToken()).not.toBe(generateToken());
  });
});

describe('hashToken', () => {
  it('gives the same hash for the same key and token', () => {
    // S18.4 depends on this: the hash of the token from the request must equal the stored hash
    expect(hashToken('test-key', 'some-token')).toBe(
      hashToken('test-key', 'some-token'),
    );
  });

  it('gives a different hash with a different key', () => {
    // without the server's key, nobody can work out the hash from a token
    expect(hashToken('test-key', 'some-token')).not.toBe(
      hashToken('other-key', 'some-token'),
    );
  });

  it('is 64 hex characters', () => {
    // sha256 gives 32 bytes, and hex writes each byte as 2 characters
    expect(hashToken('test-key', 'some-token')).toMatch(/^[0-9a-f]{64}$/);
  });
});
