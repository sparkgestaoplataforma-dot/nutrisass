import { QueryClient } from '@tanstack/react-query';

/**
 * Instância única do TanStack Query. Exportada para que a camada HTTP (`api.ts`)
 * possa descartar o cache quando a API informar que a sessão está sem clínica.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      staleTime: 1000 * 60 * 5,
    },
  },
});
