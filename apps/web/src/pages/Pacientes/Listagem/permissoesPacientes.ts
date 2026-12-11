import { ehPerfilAdministrador } from '@nutricao/shared';

/**
 * Excluir paciente (encerrar o vínculo com a clínica) é do PROPRIETARIO e do ADMIN
 * (SAASN-201). No modo AUTONOMO só existe o proprietário, que sempre pode. Quem decide
 * é a API (`roleGuard('ADMIN')` em `DELETE /pacientes/:id`).
 */
export function podeExcluirPaciente(perfil: string | null | undefined, isAutonomo: boolean): boolean {
  return isAutonomo || ehPerfilAdministrador(perfil);
}
