import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '@/stores/authStore';
import { getMe, transferirPropriedade } from '@/services/clinica';
import { listarUsuarios } from '@/services/usuario';
import { destinosDaTransferencia } from './transferenciaPropriedade';
import styles from '../ConfigPage.module.scss';

/**
 * Transferência de propriedade pelo próprio proprietário (SAASN-202). Quem recebe vira
 * PROPRIETARIO e o usuário logado vira ADMIN; depois do sucesso a sessão é recarregada
 * e as abas exclusivas do proprietário somem.
 */
export function TransferirPropriedade() {
  const queryClient = useQueryClient();
  const { user, setUser } = useAuthStore();
  const [destinoId, setDestinoId] = useState('');
  const [confirmando, setConfirmando] = useState(false);

  const { data: usuarios = [] } = useQuery({
    queryKey: ['usuarios-config'],
    queryFn: () => listarUsuarios(),
  });
  const destinos = destinosDaTransferencia(usuarios, user?.userId);
  const destino = destinos.find((u) => u.id === destinoId);

  const mutation = useMutation({
    mutationFn: (usuarioId: string) => transferirPropriedade(usuarioId),
    onSuccess: async () => {
      queryClient.invalidateQueries({ queryKey: ['usuarios-config'] });
      setUser(await getMe());
    },
  });

  return (
    <div>
      <div className={styles.header}>
        <h3>Transferir propriedade</h3>
      </div>
      <p className={styles.hint}>
        Passe a clínica para um ADMIN ou NUTRICIONISTA ativo da equipe. Ele vira o novo
        proprietário e você passa a ADMIN. Só ele poderá devolver a propriedade.
      </p>

      <div className={styles.formCard}>
        {destinos.length === 0 ? (
          <p className={styles.empty}>
            Nenhum ADMIN ou NUTRICIONISTA ativo na equipe para receber a propriedade.
          </p>
        ) : (
          <>
            <div className={styles.field}>
              <label htmlFor="destino-propriedade">Novo proprietário</label>
              <select
                id="destino-propriedade"
                value={destinoId}
                onChange={(e) => {
                  setDestinoId(e.target.value);
                  setConfirmando(false);
                }}
                disabled={mutation.isPending}
              >
                <option value="">Selecione</option>
                {destinos.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.nome} ({u.perfil})
                  </option>
                ))}
              </select>
            </div>

            {confirmando && destino && (
              <p className={styles.fieldError}>
                Confirma a transferência da clínica para <strong>{destino.nome}</strong>? Você
                deixará de ser o proprietário e perderá o acesso aos dados da clínica, ao modo de
                operação e à gestão de ADMINs.
              </p>
            )}
            {mutation.isError && (
              <p className={styles.fieldError}>
                {(mutation.error as any)?.response?.data?.message ||
                  'Erro ao transferir a propriedade'}
              </p>
            )}

            <div className={styles.formActions}>
              {confirmando ? (
                <>
                  <button
                    type="button"
                    className={styles.cancelBtn}
                    onClick={() => setConfirmando(false)}
                    disabled={mutation.isPending}
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    className={styles.submitBtn}
                    onClick={() => mutation.mutate(destinoId)}
                    disabled={mutation.isPending}
                  >
                    {mutation.isPending ? 'Transferindo...' : 'Confirmar transferência'}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className={styles.submitBtn}
                  onClick={() => setConfirmando(true)}
                  disabled={!destino}
                >
                  Transferir propriedade
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
