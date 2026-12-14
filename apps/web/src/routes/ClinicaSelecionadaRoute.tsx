import { useEffect } from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import { useAuthStore } from '@/stores/authStore';
import { getMe } from '@/services/clinica';
import { usuarioSincronizado } from './sincronizarUsuario';

/**
 * Exige uma clínica ativa na sessão. Sem ela (logo após o login ou ao voltar para a
 * seleção), redireciona para a tela de seleção de clínica antes de qualquer página
 * de dados ser montada. O isolamento real continua sendo garantido pela API.
 *
 * Ao abrir o app, atualiza o usuário salvo no navegador com o `/auth/me`: o perfil pode
 * ter mudado desde o login (ex.: quem recebeu a propriedade da clínica, SAASN-202).
 */
export function ClinicaSelecionadaRoute() {
  const temClinicaAtiva = useAuthStore((s) => s.user !== null);

  useEffect(() => {
    if (!temClinicaAtiva) return;
    let cancelado = false;
    getMe()
      .then((recebido) => {
        if (cancelado) return;
        const { user, setUser } = useAuthStore.getState();
        const atualizado = usuarioSincronizado(user, recebido);
        if (atualizado) setUser(atualizado);
      })
      // 401: o interceptor da `api` renova a sessão ou leva ao login.
      .catch(() => undefined);
    return () => {
      cancelado = true;
    };
  }, [temClinicaAtiva]);

  if (!temClinicaAtiva) {
    return <Navigate to="/selecionar-clinica" replace />;
  }

  return <Outlet />;
}
