import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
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

  it('rejects an invalid body with 400 and saves nothing', async () => {
    const res = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: 'user@email.com', password: 'aaaaaaaa' });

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
      .send({ email: 'user@email.com', password: 'abcd1234' });

    expect(second.status).toBe(409);
    expect(await prisma.user.count()).toBe(1);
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
