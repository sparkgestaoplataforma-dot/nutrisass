import { Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { EmptyState } from '@/components/Loading/EmptyState';
import { BackofficeProtectedRoute } from './BackofficeProtectedRoute';
import { ClinicaDetalhePage } from './Clinicas/ClinicaDetalhePage';
import { ClinicasPage } from './Clinicas/ClinicasPage';
import { BackofficeLayout } from './Layout/BackofficeLayout';
import { BackofficeLoginPage } from './Login/BackofficeLoginPage';

/** Cache do painel, separado do cache das clínicas (`services/queryClient.ts`). */
const backofficeQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Repetir um 401 não adianta: a sessão já foi encerrada pelo `backofficeApi`.
      retry: (falhas, erro) => falhas < 1 && !(isAxiosError(erro) && erro.response?.status === 401),
      refetchOnWindowFocus: false,
      staleTime: 1000 * 60 * 5,
    },
  },
});

/** As telas que faltam entram na F3.7 (SAASN-252 e 253), no lugar deste estado vazio. */
function EmConstrucao({ titulo }: { titulo: string }) {
  return <EmptyState title={titulo} description="Esta tela ainda não está disponível." />;
}

export function BackofficeApp() {
  return (
    <QueryClientProvider client={backofficeQueryClient}>
      <Routes>
        <Route path="login" element={<BackofficeLoginPage />} />

        <Route element={<BackofficeProtectedRoute />}>
          <Route element={<BackofficeLayout />}>
            <Route path="clinicas" element={<ClinicasPage />} />
            <Route path="clinicas/:clinicaId" element={<ClinicaDetalhePage />} />
            <Route path="catalogo" element={<EmConstrucao titulo="Catálogo" />} />
            <Route path="dashboard" element={<EmConstrucao titulo="Dashboard" />} />
            <Route path="*" element={<Navigate to="/backoffice/clinicas" replace />} />
            <Route index element={<Navigate to="/backoffice/clinicas" replace />} />
          </Route>
        </Route>
      </Routes>
    </QueryClientProvider>
  );
}
