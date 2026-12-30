import { Server as HttpServer } from 'http';
import { Server, type Socket } from 'socket.io';
import { env } from '../../config/env.js';
import { autenticarAccessToken } from '@/modules/auth/application/sessao';
import { buscarVinculoUsuarioAtivo } from '@/modules/vinculos/infra/vinculos.service';
import { caixaNotificacoes } from '@/modules/notificacoes/infra/notificacoes.service';

let io: Server;

/**
 * Mesmas regras do `authMiddleware`: token de acesso válido, do contexto vigente da
 * sessão, com clínica selecionada e vínculo ATIVO (as salas do socket são por clínica).
 */
async function autenticarSocket(token: string) {
  const { userId, clinicaId } = await autenticarAccessToken(token);
  if (!clinicaId) throw new Error('Nenhuma clínica selecionada');
  if (!(await buscarVinculoUsuarioAtivo(userId, clinicaId))) {
    throw new Error('Vínculo inativo ou inexistente');
  }
  return { userId, clinicaId };
}

/**
 * Confere o vínculo de novo, já dentro das salas (SAASN-251). Se o acesso foi cortado durante o
 * handshake, `derrubarSockets` rodou antes de o socket entrar e não o alcançou. Na dúvida
 * (falha ao ler o vínculo), a conexão cai: ela recebe dados da agenda.
 */
async function derrubarSePerdeuAcesso(socket: Socket): Promise<void> {
  const { userId, clinicaId } = socket.data;
  try {
    if (await buscarVinculoUsuarioAtivo(userId, clinicaId)) return;
  } catch (erro) {
    console.error(`[Socket] Falha ao conferir o vínculo (${socket.id}):`, erro);
  }
  socket.disconnect(true);
}

export function initSocket(httpServer: HttpServer) {
  const allowedOrigins = env.ALLOWED_ORIGINS.split(',').map((o) => o.trim());

  io = new Server(httpServer, {
    cors: {
      origin: allowedOrigins,
      methods: ['GET', 'POST'],
      credentials: true,
      allowedHeaders: ['Authorization'],
    },
  });

  // Middleware de autenticação JWT
  io.use((socket, next) => {
    const token = socket.handshake.auth.token as string | undefined;

    if (!token) {
      console.warn(`[Socket] Conexão recusada: token ausente (${socket.id})`);
      return next(new Error('Token não fornecido'));
    }

    autenticarSocket(token)
      .then(({ userId, clinicaId }) => {
        socket.data.userId = userId;
        socket.data.clinicaId = clinicaId;
        next();
      })
      .catch(() => {
        console.warn(`[Socket] Conexão recusada: token inválido ou acesso revogado (${socket.id})`);
        next(new Error('Token inválido ou expirado'));
      });
  });

  io.on('connection', (socket) => {
    const { userId, clinicaId } = socket.data;
    console.log(`[Socket] Conectado: ${socket.id} | userId: ${userId} | clinicaId: ${clinicaId}`);

    // Entrar automaticamente nas rooms do usuário e da clínica
    socket.join(caixaNotificacoes(userId, clinicaId));
    socket.join(`clinica:${clinicaId}`);
    void derrubarSePerdeuAcesso(socket);

    socket.on('disconnect', () => {
      console.log(`[Socket] Desconectado: ${socket.id} | userId: ${userId}`);
    });
  });

  return io;
}

export function getIO(): Server {
  if (!io) throw new Error('Socket.io not initialized');
  return io;
}
