import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { OperadorAutenticado, SessaoOperador } from '@nutricao/shared';

/**
 * Sessão do operador da plataforma, separada da sessão das clínicas (`authStore`): nenhuma lê
 * nem altera a outra. Fica no `sessionStorage`, então some ao fechar a aba. Não há refresh
 * token: quando o token expira, o operador faz login de novo.
 */
interface BackofficeAuthState {
  accessToken: string | null;
  operador: OperadorAutenticado | null;
  entrar: (sessao: SessaoOperador) => void;
  sair: () => void;
}

export const useBackofficeAuthStore = create<BackofficeAuthState>()(
  persist(
    (set) => ({
      accessToken: null,
      operador: null,
      entrar: ({ accessToken, operador }) => set({ accessToken, operador }),
      sair: () => set({ accessToken: null, operador: null }),
    }),
    {
      name: 'backoffice-auth',
      storage: createJSONStorage(() => sessionStorage),
      partialize: ({ accessToken, operador }) => ({ accessToken, operador }),
    },
  ),
);
