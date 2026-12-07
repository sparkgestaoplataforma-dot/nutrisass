import { useCallback } from 'react';
import { useAuthStore } from '@/stores/authStore';
import { registroDeOutraClinica, type OrigemRegistro } from '@/utils/origemRegistro';

/** `ehDeOutraClinica(registro)`: compara a origem do registro com a clínica ativa da sessão. */
export function useOrigemRegistro() {
  const clinicaIdAtiva = useAuthStore((s) => s.user?.clinicaId);

  const ehDeOutraClinica = useCallback(
    (registro: OrigemRegistro) => registroDeOutraClinica(registro, clinicaIdAtiva),
    [clinicaIdAtiva],
  );

  return { ehDeOutraClinica };
}
