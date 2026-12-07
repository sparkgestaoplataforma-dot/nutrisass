import { useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { revogarConsentimento, validarLinkRevogacao } from '@/services/consentimento';
import { mensagemErroApi } from '@/services/api';
import { IdentidadeForm } from './IdentidadeForm';
import styles from './Consentimento.module.scss';

/**
 * Página PÚBLICA de revogação: link de revogação (uso único, enviado ao paciente após
 * o aceite) + confirmação de CPF e data de nascimento. A revogação interrompe o acesso
 * da clínica ao histórico de outras clínicas sem apagar nenhum registro.
 */
export function RevogarConsentimentoPage() {
  const { token = '' } = useParams<{ token: string }>();

  const validacao = useQuery({
    queryKey: ['consentimento-revogacao', token],
    queryFn: () => validarLinkRevogacao(token),
    retry: false,
    staleTime: Infinity,
  });

  const revogar = useMutation({ mutationFn: revogarConsentimento });
  const linkInvalido =
    validacao.isError || (isAxiosError(revogar.error) && revogar.error.response?.status === 404);

  function conteudo() {
    if (validacao.isLoading) return <p className={styles.texto}>Verificando o link...</p>;

    if (linkInvalido || !validacao.data) {
      return (
        <>
          <h1>Link indisponível</h1>
          <p className={styles.texto}>Este link é inválido, expirou ou já foi utilizado.</p>
        </>
      );
    }

    if (revogar.isSuccess) {
      return (
        <>
          <h1>Autorização revogada</h1>
          <p className={styles.texto}>
            A clínica <strong>{validacao.data.clinicaSolicitante.nome}</strong> não poderá mais consultar
            os registros do seu histórico feitos em outras clínicas. Nenhum registro foi apagado.
          </p>
        </>
      );
    }

    return (
      <>
        <h1>Revogar autorização de compartilhamento</h1>
        <p className={styles.texto}>
          Você autorizou a clínica <strong>{validacao.data.clinicaSolicitante.nome}</strong> a consultar
          o seu histórico clínico. Ao revogar, ela passa a ver apenas os registros feitos por ela mesma.
        </p>
        <IdentidadeForm
          textoBotao="Revogar autorização"
          enviando={revogar.isPending}
          erro={revogar.isError ? mensagemErroApi(revogar.error, 'Não foi possível revogar a autorização.') : null}
          onConfirmar={(dados) => revogar.mutate({ token, ...dados })}
        />
      </>
    );
  }

  return (
    <main className={styles.pagina}>
      <section className={styles.cartao}>{conteudo()}</section>
    </main>
  );
}
