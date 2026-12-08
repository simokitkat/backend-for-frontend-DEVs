import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

export function generateOtp() {
  const n = randomInt(1_000_000);

  return n.toString().padStart(6, '0');
}

// scrambles the code together with the attempt id
export function hashOtp(key: string, attemptId: string, code: string): string {
  return createHmac('sha256', key).update(`${attemptId}:${code}`).digest('hex');
}

export function verifyOtp(
  key: string,
  attemptId: string,
  code: string,
  storedHash: string,
): boolean {
  const requestPayloadHash = hashOtp(key, attemptId, code);

  return timingSafeEqual(
    Buffer.from(requestPayloadHash),
    Buffer.from(storedHash),
  );
}
