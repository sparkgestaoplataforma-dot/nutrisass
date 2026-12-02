import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { AuthTokens, AuthUser } from '@nutricao/shared';

/**
 * Sessão do navegador em duas camadas:
 * - autenticação (tokens): aberta no login, encerrada apenas no logout;
 * - clínica ativa (`user` + `clinicaNome`): definida na tela de seleção e removida
 *   ao voltar para ela. `user === null` com tokens = autenticado, sem clínica.
 *
 * O contexto da clínica é sempre o devolvido pela API (`GET /auth/me`), nunca
 * montado no cliente.
 */
interface AuthState {
  accessToken: string | null;
  refreshToken: string | null;
  /** Contexto da clínica ativa; `null` enquanto nenhuma clínica foi selecionada. */
  user: AuthUser | null;
  /** Nome da clínica ativa, exibido na navegação. */
  clinicaNome: string | null;
  setTokens: (accessToken: string, refreshToken: string) => void;
  setUser: (user: AuthUser) => void;
  /** Login: sessão autenticada, ainda sem clínica. */
  iniciarSessao: (tokens: AuthTokens) => void;
  /** Clínica selecionada: os tokens da clínica já devem ter sido gravados. */
  entrarNaClinica: (user: AuthUser, clinicaNome: string | null) => void;
  /**
   * Troca ATÔMICA de clínica: grava, numa única atualização, os tokens da nova clínica
   * e o contexto carregado com eles (nunca tokens de uma clínica com o usuário de outra).
   */
  definirContextoDaClinica: (tokens: AuthTokens, user: AuthUser, clinicaNome: string | null) => void;
  /** Volta à seleção mantendo a autenticação (tokens sem clínica). */
  voltarParaSelecao: (tokens: AuthTokens) => void;
  logout: () => void;
  isAuthenticated: () => boolean;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      accessToken: null,
      refreshToken: null,
      user: null,
      clinicaNome: null,

      setTokens: (accessToken, refreshToken) => {
        set({ accessToken, refreshToken });
      },

      setUser: (user) => {
        set({ user });
      },

      iniciarSessao: ({ accessToken, refreshToken }) => {
        set({ accessToken, refreshToken, user: null, clinicaNome: null });
      },

      entrarNaClinica: (user, clinicaNome) => {
        set({ user, clinicaNome });
      },

      definirContextoDaClinica: ({ accessToken, refreshToken }, user, clinicaNome) => {
        set({ accessToken, refreshToken, user, clinicaNome });
      },

      voltarParaSelecao: ({ accessToken, refreshToken }) => {
        set({ accessToken, refreshToken, user: null, clinicaNome: null });
      },

      logout: () => {
        set({ accessToken: null, refreshToken: null, user: null, clinicaNome: null });
      },

      isAuthenticated: () => {
        return !!get().accessToken;
      },
    }),
    {
      name: 'nutricao-auth',
      partialize: (state) => ({
        accessToken: state.accessToken,
        refreshToken: state.refreshToken,
        user: state.user,
        clinicaNome: state.clinicaNome,
      }),
    },
  ),
);
