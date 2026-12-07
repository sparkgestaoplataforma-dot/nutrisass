import express from 'express';
import cors from 'cors';
import 'express-async-errors';
import { router } from './routes/index.js';
import { errorHandler } from './shared/middlewares/errorHandler.js';
import { env } from "./config/env.js";
import { aplicarTrustProxy } from "./config/trust-proxy.js";
const app = express();

// IP real do cliente atrás do proxy do Railway, para o rate limit por IP (SAASN-196).
aplicarTrustProxy(app, env.TRUST_PROXY_HOPS);

app.use(
  cors({
    origin: env.ALLOWED_ORIGINS,
    credentials: true,
  }),
);
// Limite ampliado para permitir upload de logomarcas (clínica/convênio) em base64
app.use(express.json({ limit: '5mb' }));

app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.use('/api', router);

app.use(errorHandler);

export { app };
