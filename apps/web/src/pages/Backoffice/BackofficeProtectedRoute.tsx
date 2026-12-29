import { Navigate, Outlet } from 'react-router-dom';
import { useBackofficeAuthStore } from '@/stores/backofficeAuthStore';

/** Exige um operador logado. A sessão das clínicas não conta aqui. */
export function BackofficeProtectedRoute() {
  const logado = useBackofficeAuthStore((s) => s.accessToken !== null);
  return logado ? <Outlet /> : <Navigate to="/backoffice/login" replace />;
}
