import { Router } from "express";
import { authRoutes } from "../modules/auth/infra/auth.routes.js";
import { agendaRoutes } from "../modules/agenda/infra/agenda.routes.js";
import { pacientesRoutes } from "../modules/pacientes/infra/pacientes.routes.js";
import { conveniosRoutes } from "../modules/convenios/infra/convenios.routes.js";
import { prontuarioRoutes } from "../modules/prontuario/infra/prontuario.routes.js";
import { examesRoutes } from "../modules/exames/infra/exames.routes.js";
import { usuariosRoutes } from "../modules/usuarios/infra/usuarios.routes.js";
import { relatoriosRoutes } from "../modules/relatorios/infra/relatorios.routes.js";
import { dashboardRoutes } from "../modules/dashboard/infra/dashboard.routes.js";
import { clinicaRoutes } from "../modules/clinica/infra/clinica.routes.js";
import { questionariosRoutes } from "../modules/questionarios/infra/questionarios.routes.js";
import { modulosRoutes } from "../modules/modulos/infra/modulos.routes.js";
import { avaliacoesRoutes } from "../modules/avaliacoes/infra/avaliacoes.routes.js";
import { planosAlimentaresRoutes } from "../modules/planos-alimentares/infra/planos-alimentares.routes.js";
import { alimentosRoutes } from "../modules/alimentos/infra/alimentos.routes.js";
import { notificacaoRoutes } from "../modules/notificacoes/infra/notificacoes.routes.js";
import { consentimentosRoutes } from "../modules/consentimentos/infra/consentimentos.routes.js";
import { assinaturasRoutes } from "../modules/assinaturas/infra/assinaturas.routes.js";
import { backofficeRoutes } from "../modules/backoffice/infra/backoffice.routes.js";

const router = Router();

router.use("/clinica", clinicaRoutes);
router.use("/dashboard", dashboardRoutes);
router.use("/auth", authRoutes);
router.use("/agendamentos", agendaRoutes);
router.use("/pacientes", pacientesRoutes);
router.use("/convenios", conveniosRoutes);
router.use("/prontuario", prontuarioRoutes);
router.use("/exames", examesRoutes);
router.use("/usuarios", usuariosRoutes);
router.use("/relatorios", relatoriosRoutes);
router.use("/questionarios", questionariosRoutes);
router.use("/modulos", modulosRoutes);
router.use("/avaliacoes", avaliacoesRoutes);
router.use("/planos-alimentares", planosAlimentaresRoutes);
router.use("/alimentos", alimentosRoutes);
router.use("/notificacoes", notificacaoRoutes);
router.use("/consentimentos", consentimentosRoutes);
router.use("/assinaturas", assinaturasRoutes);
// Operador da plataforma: autenticação própria, sem o `authMiddleware` das clínicas.
router.use("/backoffice", backofficeRoutes);

export { router };
