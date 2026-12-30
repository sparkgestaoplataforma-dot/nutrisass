import type { Request, Response, NextFunction } from 'express';
import { CODIGOS_ERRO, type ChaveRecurso } from '@nutricao/shared';
import { AppError } from './errorHandler.js';
import { obterEntitlements } from '@/modules/assinaturas/infra/entitlements.service';

/**
 * Libera a rota só quando o recurso está no plano da clínica da sessão (SAASN-208,
 * regra 05 §1). Recurso desligado → `402` com `codigo: 'FEATURE_LOCKED'`, que o cliente
 * usa para abrir o modal de upgrade.
 *
 * - Deve ser usado SEMPRE após `authMiddleware` (a clínica vem da sessão, nunca do payload)
 *   e depois dos guards de perfil (`roleGuard`/`clinicalGuard`): quem não pode usar a rota
 *   em plano nenhum recebe `403`, e não o `402` que abre o modal de upgrade.
 * - Vale para todos os perfis e modos (AUTONOMO inclusive): é limite comercial, não de
 *   permissão. Não substitui `roleGuard`/`clinicalGuard`.
 * - Lê os limites do cache (`obterEntitlements`). Recurso ausente nos limites = desligado.
 */
export function featureGuard(chave: ChaveRecurso) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user?.clinicaId) {
      throw new AppError('Não autenticado', 401);
    }

    const { recursos } = await obterEntitlements(req.user.clinicaId);
    if (recursos[chave] !== true) {
      throw new AppError(
        'Este recurso não está disponível no plano da clínica.',
        402,
        CODIGOS_ERRO.FEATURE_LOCKED,
      );
    }

    next();
  };
}
