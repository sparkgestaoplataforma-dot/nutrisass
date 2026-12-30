import { createServer } from 'http';
import { app } from './app.js';
import { env } from './config/env.js';
import { validarSegredosBackoffice } from './config/validar-env-backoffice.js';
import { ouvirPedidosDeDerrubada } from './shared/providers/derrubar-sockets.js';
import { initSocket } from './shared/providers/socket.js';

validarSegredosBackoffice(env);

const httpServer = createServer(app);

initSocket(httpServer);
ouvirPedidosDeDerrubada();

httpServer.listen(env.PORT, () => {
  console.log(`API running on http://localhost:${env.PORT}`);
});
