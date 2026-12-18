import { Router } from "express";
import {
  createUsuarioSchema,
  redefinirSenhaSchema,
  updateUsuarioSchema,
  updateMeuPerfilSchema,
  verifyEmailSchema,
} from "@nutricao/shared";
import { validate } from "@/shared/middlewares/validate";
import { authMiddleware, roleGuard } from "@/shared/middlewares/auth";
import { esqueciSenhaRateLimiter, redefinirSenhaRateLimiter } from "@/shared/middlewares/rateLimiter";
import * as controller from "./usuarios.controller.js";

const router = Router();

// Recuperação de senha (públicas): link de uso único enviado ao e-mail do usuário.
router.post("/esqueci-senha", esqueciSenhaRateLimiter, validate(verifyEmailSchema), controller.esqueciSenha);
router.post("/redefinir-senha", redefinirSenhaRateLimiter, validate(redefinirSenhaSchema), controller.redefinirSenha);

router.use(authMiddleware);

// Perfil do próprio usuário autenticado (todos os perfis e modo AUTONOMO)
router.get("/meu-perfil", controller.meuPerfil);
router.put("/meu-perfil", validate(updateMeuPerfilSchema), controller.atualizarMeuPerfil);

// Listagem de nutricionistas (todos os perfis precisam para filtros de UI).
// O `clinicaId` da URL é mantido por compatibilidade, mas ignorado: a clínica vem
// sempre da sessão (impede listar profissionais de outra clínica).
router.get("/nutricionistas/clinicaId/:clinicaId", roleGuard("ADMIN", "NUTRICIONISTA", "SECRETARIA"), controller.listarNutricionistas);

// Gerenciamento de usuários (PROPRIETARIO, ADMIN e SECRETARIA; o roleGuard sempre libera o
// PROPRIETARIO). Quais perfis cada um concede, edita e exclui é checado no service (SAASN-201).
router.get("/", roleGuard("ADMIN", "SECRETARIA"), controller.listar);
router.post("/", validate(createUsuarioSchema), roleGuard("ADMIN", "SECRETARIA"), controller.criar);
router.put("/:id", validate(updateUsuarioSchema), roleGuard("ADMIN", "SECRETARIA"), controller.editar);
router.delete("/:id", roleGuard("ADMIN"), controller.excluir);

export { router as usuariosRoutes };
