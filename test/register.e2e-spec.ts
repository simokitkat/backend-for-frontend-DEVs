import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import argon2 from 'argon2';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

describe('POST /auth/register (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();

    await app.init();

    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    await prisma.user.deleteMany();
  });

  afterAll(async () => {
    await app.close();
  });

  it('registers a new user and returns 201 with id, email and status', async () => {
    const newUser = { email: 'user@email.com', password: 'abcd1234' };

    const res = await request(app.getHttpServer())
      .post('/auth/register')
      .send(newUser);

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: expect.any(String),
      email: newUser.email,
      status: 'active',
    });
  });

  it('returns the email trimmed and lowercased', async () => {
    const res = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: '  User@Email.COM ', password: 'abcd1234' });

    expect(res.status).toBe(201);
    expect(res.body.email).toBe('user@email.com'); // the course: trim and lowercase before storing
  });

  it('stores only an argon2id hash, and keeps the spaces around the password', async () => {
    const password = ' abcd1234 '; // a space at each end: the course says they are part of the password

    await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: 'user@email.com', password });

    const user = await prisma.user.findUniqueOrThrow({
      where: { email: 'user@email.com' },
    });
    expect(user.passwordHash.startsWith('$argon2id$')).toBe(true); // a slow hash, with its salt inside the string
    expect(user.passwordHash).not.toContain('abcd1234'); // the password itself is nowhere in the row
    expect(await argon2.verify(user.passwordHash, ' abcd1234 ')).toBe(true); // the exact password matches…
    expect(await argon2.verify(user.passwordHash, 'abcd1234')).toBe(false); // …without its spaces it does not
  });

  it('rejects a password that breaks the policy with 400 and saves nothing', async () => {
    const res = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: 'user@email.com', password: 'aaaaaaaa' }); // 8 letters, no digit

    expect(res.status).toBe(400);
    expect(await prisma.user.count()).toBe(0);
  });

  it('rejects an invalid email with 400 and saves nothing', async () => {
    const res = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: 'user@', password: 'abcd1234' }); // a good password, so only the email is wrong

    expect(res.status).toBe(400);
    expect(await prisma.user.count()).toBe(0);
  });

  it('rejects an already registered email with 409, whatever the letter case', async () => {
    const first = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: 'user@email.com', password: 'abcd1234' });
    expect(first.status).toBe(201);

    const second = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: '  USER@Email.com ', password: 'abcd1234' }); // the same address once trimmed and lowercased

    expect(second.status).toBe(409);
    expect(await prisma.user.count()).toBe(1);
  });

  it('treats user+tag@ as a separate address', async () => {
    const plain = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: 'user@email.com', password: 'abcd1234' });
    const tagged = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: 'user+tag@email.com', password: 'abcd1234' });

    expect(plain.status).toBe(201);
    expect(tagged.status).toBe(201); // the course: the +tag is not stripped, so it is not a duplicate
    expect(await prisma.user.count()).toBe(2);
  });

  it('lets exactly one of two simultaneous registrations win', async () => {
    const body = { email: 'user@email.com', password: 'abcd1234' };

    const responses = await Promise.all([
      request(app.getHttpServer()).post('/auth/register').send(body),
      request(app.getHttpServer()).post('/auth/register').send(body),
    ]);

    const statuses = responses.map((res) => res.status);
    expect(statuses).toContain(201); // the winner
    expect(statuses).toContain(409); // the loser: never a 500
    expect(await prisma.user.count()).toBe(1);
  });
});
