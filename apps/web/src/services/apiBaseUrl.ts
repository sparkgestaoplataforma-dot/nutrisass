/** Base da API, comum ao cliente das clínicas (`api.ts`) e ao do backoffice (`backofficeApi.ts`). */
export const apiBaseUrl = import.meta.env.VITE_API_URL
  ? `${import.meta.env.VITE_API_URL}/api`
  : '/api';
