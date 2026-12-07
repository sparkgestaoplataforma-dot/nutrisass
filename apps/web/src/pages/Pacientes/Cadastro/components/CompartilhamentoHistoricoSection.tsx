import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SituacaoCompartilhamentoHistorico, SolicitacaoConsentimentoResponse } from '@nutricao/shared';
import { buscarSituacaoCompartilhamento, solicitarCompartilhamento } from '@/services/pacientes';
import { mensagemErroApi } from '@/services/api';
import styles from '../PacienteFormPage.module.scss';

const DESCRICAO: Record<SituacaoCompartilhamentoHistorico, string> = {
  NAO_SOLICITADO: 'Sua clínica ainda não solicitou autorização para consultar o histórico deste paciente em outras clínicas.',
  PENDENTE: 'Aguardando a resposta do paciente à solicitação enviada para o e-mail dele.',
  AUTORIZADO: 'O paciente autorizou sua clínica a consultar todo o histórico clínico dele, inclusive o registrado em outras clínicas.',
  RECUSADO: 'O paciente recusou o compartilhamento. Sua clínica vê apenas os próprios registros.',
  REVOGADO: 'O paciente revogou a autorização. Sua clínica vê apenas os próprios registros.',
  EXPIRADO: 'A solicitação expirou sem resposta do paciente.',
};

/** Mensagem sobre a solicitação de autorização (após vincular ou solicitar novamente). */
export function mensagemSolicitacao(resultado: SolicitacaoConsentimentoResponse): string | null {
  switch (resultado.situacao) {
    case 'SOLICITADO':
      return resultado.emailEnviado
        ? 'Enviamos ao e-mail do paciente um pedido de autorização para que sua clínica consulte o histórico clínico registrado em outras clínicas. Até o aceite, você verá apenas os registros feitos pela sua clínica.'
        : 'O pedido de autorização foi registrado, mas não foi possível enviá-lo por e-mail (o paciente pode não ter e-mail cadastrado na identidade). Até o aceite, você verá apenas os registros feitos pela sua clínica.';
    case 'JA_AUTORIZADO':
      return 'O paciente já autorizou sua clínica a consultar o histórico clínico.';
    case 'NAO_NECESSARIO':
      return null;
  }
}

/**
 * Situação da autorização de compartilhamento do histórico PARA esta clínica. A clínica
 * pode solicitar (ou solicitar novamente), mas nunca revogar em nome do paciente.
 */
export function CompartilhamentoHistoricoSection({ pacienteId }: { pacienteId: string }) {
  const queryClient = useQueryClient();
  const chave = ['paciente-compartilhamento', pacienteId];

  const { data: situacao } = useQuery({
    queryKey: chave,
    queryFn: () => buscarSituacaoCompartilhamento(pacienteId),
  });

  const solicitar = useMutation({
    mutationFn: () => solicitarCompartilhamento(pacienteId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: chave }),
  });

  if (!situacao) return null;

  const podeSolicitar = situacao !== 'AUTORIZADO';
  const mensagem = solicitar.data ? mensagemSolicitacao(solicitar.data) : null;

  return (
    <div className={styles.section}>
      <h3>Compartilhamento do histórico clínico</h3>
      <p className={styles.nota}>{DESCRICAO[situacao]}</p>
      {mensagem && <div className={styles.avisoInfo}>{mensagem}</div>}
      {solicitar.isError && (
        <div className={styles.apiError}>
          {mensagemErroApi(solicitar.error, 'Não foi possível solicitar a autorização')}
        </div>
      )}
      {podeSolicitar && (
        <button
          type="button"
          className={styles.linkBtn}
          onClick={() => solicitar.mutate()}
          disabled={solicitar.isPending}
        >
          {situacao === 'PENDENTE' ? 'Reenviar solicitação ao paciente' : 'Solicitar autorização ao paciente'}
        </button>
      )}
    </div>
  );
}
