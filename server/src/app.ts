import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { config } from './config';
import { errorHandler, notFound } from './errors';
import { adminRouter } from './routes/admin';
import { approvalsRouter } from './routes/approvals';
import { authRouter } from './routes/auth';
import { historyRouter } from './routes/history';
import { joinRouter } from './routes/join';
import { mediaRouter } from './routes/media';
import { invitationsRouter, membersRouter } from './routes/members';
import { memorialsRouter } from './routes/memorials';
import { notificationsRouter } from './routes/notifications';
import { publicRouter, qrRedirectRouter } from './routes/public';
import { storyRouter } from './routes/story';
import { casesRouter, memorialSupportRouter, reportRouter } from './routes/support';
import { tributesRouter } from './routes/tributes';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1); // so visitor IPs are right behind a host like Render or Railway
  app.use(helmet());
  app.use(cors({ origin: config.appUrl }));
  app.use(express.json({ limit: '1mb' }));

  app.get('/health', (_req, res) => res.json({ ok: true }));

  // Visitors
  app.use('/api/public', publicRouter);
  app.use('/api/public', reportRouter);
  app.use(qrRedirectRouter);

  // Families
  app.use('/api/auth', authRouter);
  app.use('/api/invitations', invitationsRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/memorials/:id/approvals', approvalsRouter);
  app.use('/api/memorials/:id', membersRouter);
  app.use('/api/memorials/:id', storyRouter);
  app.use('/api/memorials/:id', mediaRouter);
  app.use('/api/memorials/:id', tributesRouter);
  app.use('/api/memorials/:id', historyRouter);
  app.use('/api/memorials/:id', joinRouter);
  app.use('/api/memorials/:id', memorialSupportRouter);
  app.use('/api/cases', casesRouter);
  app.use('/api/memorials', memorialsRouter);

  // Site support
  app.use('/api/admin', adminRouter);

  app.use((_req, _res, next) => next(notFound()));
  app.use(errorHandler);
  return app;
}