import { generateOtp, hashOtp, verifyOtp } from './secrets.js';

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
