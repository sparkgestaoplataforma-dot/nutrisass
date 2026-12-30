import { Router } from "express";
import {
  createPacienteSchema,
  updatePacienteSchema,
  updateIdentidadePacienteSchema,
  verificarCpfPacienteSchema,
  vincularPacienteSchema,
  createPacienteQuestionarioAvaliacaoSchema,
} from "@nutricao/shared";

import { validate } from "@/shared/middlewares/validate";
import { authMiddleware, roleGuard } from "@/shared/middlewares/auth";
import { clinicalGuard } from "@/shared/middlewares/clinicalGuard";
import {
  consultaCpfRateLimiter,
  nomePacienteQuestionarioRateLimiter,
  respostaQuestionarioRateLimiter,
} from "@/shared/middlewares/rateLimiter";
import * as controller from "./pacientes.controller.js";

const router = Router();

// Rotas públicas. O consentimento de compartilhamento NÃO é coletado aqui: tem
// fluxo próprio em `/consentimentos`.
router.post(
  "/:id/questionarios/:questionarioId/avaliacoes",
  respostaQuestionarioRateLimiter,
  validate(createPacienteQuestionarioAvaliacaoSchema),
  controller.criarAvaliacao,
);

// Nome do paciente para a tela pública de questionário, lido da ficha da clínica dona
// do questionário (só vínculo ATIVO). Rate limit contra varredura de ids (SAASN-190).
router.get(
  "/:id/questionarios/:questionarioId/nome",
  nomePacienteQuestionarioRateLimiter,
  controller.buscarNomeNoQuestionario,
);

// Rotas autenticadas
router.use(authMiddleware);

router.get("/", controller.listar);
// Antes de "/:id". Pacientes "excluídos" para atender o pedido de eliminação (SAASN-195).
router.get("/inativos", roleGuard("ADMIN"), controller.listarInativos);
// CPF no corpo (não na URL) para não ser registrado em logs de acesso.
router.post(
  "/verificar-cpf",
  consultaCpfRateLimiter,
  validate(verificarCpfPacienteSchema),
  controller.verificarCpf,
);
router.post("/vincular", validate(vincularPacienteSchema), controller.vincular);
router.get("/:id/avaliacoes", clinicalGuard, controller.listarAvaliacoes);
router.get("/:id", controller.buscarPorId);
router.post("/", validate(createPacienteSchema), controller.criar);
router.put("/:id", validate(updatePacienteSchema), controller.editar);
router.patch("/:id/identidade", validate(updateIdentidadePacienteSchema), controller.corrigirIdentidade);
router.get("/:id/compartilhamento", controller.situacaoCompartilhamento);
router.post("/:id/compartilhamento/solicitar", controller.solicitarCompartilhamento);
// Excluir (encerrar o vínculo) é do PROPRIETARIO e do ADMIN; no modo AUTONOMO o roleGuard
// libera o único usuário (SAASN-201).
router.delete("/:id", roleGuard("ADMIN"), controller.excluir);
// Pedido de eliminação do titular (LGPD — SAASN-195): irreversível, somente PROPRIETARIO e
// ADMIN (o roleGuard libera o PROPRIETARIO e, no modo AUTONOMO, o único usuário).
router.get("/:id/anonimizacao/previa", roleGuard("ADMIN"), controller.previaAnonimizacao);
router.post("/:id/anonimizar", roleGuard("ADMIN"), controller.anonimizar);

export { router as pacientesRoutes };
