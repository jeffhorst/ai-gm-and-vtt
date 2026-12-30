import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthService, AuthUser } from '../auth/auth-service.js';

export function extractBearerToken(req: FastifyRequest): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice('Bearer '.length).trim();
  }
  const q = req.query as Record<string, unknown> | undefined;
  if (req.url.startsWith('/ws/') && q && typeof q.token === 'string' && q.token.trim().length > 0) {
    return q.token.trim();
  }
  const cookie = req.headers.cookie
    ?.split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith('vtt_session='));
  return cookie?.slice('vtt_session='.length) || null;
}

/**
 * Resolves the authenticated user via Bearer/query token, falling back cleanly
 * to the local Solo GM account when no token is provided and solo mode is allowed.
 */
export function resolveRequestUser(
  req: FastifyRequest,
  auth: AuthService,
  allowSoloFallback: boolean,
): AuthUser | null {
  const token = extractBearerToken(req);
  if (token) {
    return auth.getUserByToken(token);
  }
  if (allowSoloFallback && !req.headers.authorization) {
    return auth.getSoloGmUser();
  }
  return null;
}

// Only read endpoints opt in to preview. Authorization always uses membership.
export function campaignAccess(auth: AuthService, allowSoloFallback: boolean) {
  return (
    req: FastifyRequest,
    campaignId: string,
    preview?: { viewAs?: string; actorId?: string },
  ) => {
    const user = resolveRequestUser(req, auth, allowSoloFallback);
    if (!user) return null;
    const membership = auth.getViewerContext(campaignId, user.id);
    if (!membership) return null;
    const viewer =
      membership.role === 'gm' && preview?.viewAs === 'player'
        ? {
            role: 'player' as const,
            userId: user.id,
            actorIds: preview.actorId ? [preview.actorId] : [],
          }
        : membership;
    return { user, viewer, membership };
  };
}

const RegisterSchema = z.object({
  username: z.string().min(2).max(40),
  displayName: z.string().min(1).max(80),
  password: z.string().min(4).max(128),
});

const LoginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

export function registerAuthRoutes(
  app: FastifyInstance,
  auth: AuthService,
  allowSoloFallback: boolean,
  secureCookie: boolean,
): void {
  const cookieFlags = `; Path=/; HttpOnly; SameSite=Strict${secureCookie ? '; Secure' : ''}`;
  app.post('/api/auth/register', async (req, reply) => {
    const parsed = RegisterSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }
    try {
      const user = auth.registerUser(parsed.data);
      return reply.code(201).send({ user });
    } catch (err) {
      return reply.code(409).send({
        error: err instanceof Error ? err.message : 'Unable to register user.',
      });
    }
  });

  app.post('/api/auth/login', async (req, reply) => {
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }
    const result = auth.login(parsed.data.username, parsed.data.password);
    if (!result) {
      return reply.code(401).send({ error: 'Invalid credentials.' });
    }
    return reply
      .header('Cache-Control', 'no-store')
      .header('Set-Cookie', `vtt_session=${result.token}${cookieFlags}`)
      .send(result);
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const token = extractBearerToken(req);
    if (token) auth.logout(token);
    return reply.header('Set-Cookie', `vtt_session=; Max-Age=0${cookieFlags}`).code(204).send();
  });

  app.get('/api/auth/me', async (req, reply) => {
    const user = resolveRequestUser(req, auth, allowSoloFallback);
    if (!user) return reply.code(401).send({ error: 'Unauthorized.' });
    return reply.send({ user });
  });
}
