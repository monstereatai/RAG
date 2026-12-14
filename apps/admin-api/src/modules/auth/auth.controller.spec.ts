import { RequestMethod, ValidationPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

describe('AuthController refresh routes', () => {
  const authService = { refreshToken: jest.fn() };
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: authService }],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    authService.refreshToken.mockResolvedValue({ access_token: 'access', refresh_token: 'refresh' });
  });

  it('accepts the refresh token from a POST body', async () => {
    const handler = AuthController.prototype.refreshPost;
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe('refresh');
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(RequestMethod.POST);

    await request(app.getHttpServer())
      .post('/auth/refresh')
      .send({ refresh_token: 'body-refresh' })
      .expect(200);
    expect(authService.refreshToken).toHaveBeenCalledWith('body-refresh');
  });

  it('keeps the legacy GET query route during client migration', async () => {
    const handler = AuthController.prototype.refreshLegacy;
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe('refresh');
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(RequestMethod.GET);

    await request(app.getHttpServer())
      .get('/auth/refresh')
      .query({ refresh_token: 'query-refresh' })
      .expect(200);
    expect(authService.refreshToken).toHaveBeenCalledWith('query-refresh');
  });

  it('rejects a missing refresh token before calling the auth service', async () => {
    await request(app.getHttpServer()).post('/auth/refresh').send({}).expect(400);
    expect(authService.refreshToken).not.toHaveBeenCalled();
  });
});
