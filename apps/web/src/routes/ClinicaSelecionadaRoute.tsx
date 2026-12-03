import { Navigate, Outlet } from 'react-router-dom';
import { useAuthStore } from '@/stores/authStore';

/**
 * Exige uma clínica ativa na sessão. Sem ela (logo após o login ou ao voltar para a
 * seleção), redireciona para a tela de seleção de clínica antes de qualquer página
 * de dados ser montada. O isolamento real continua sendo garantido pela API.
 */
export function ClinicaSelecionadaRoute() {
  const temClinicaAtiva = useAuthStore((s) => s.user !== null);

  if (!temClinicaAtiva) {
    return <Navigate to="/selecionar-clinica" replace />;
  }

  return <Outlet />;
}
