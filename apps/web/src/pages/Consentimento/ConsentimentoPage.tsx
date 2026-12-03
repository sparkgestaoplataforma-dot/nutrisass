import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import type { DecisaoConsentimentoResponse, TermoConsentimentoApresentado } from '@nutricao/shared';
import {
  decidirConsentimento,
  validarLinkConsentimento,
  verificarIdentidadeConsentimento,
} from '@/services/consentimento';
import { mensagemErroApi } from '@/services/api';
import { IdentidadeForm } from './IdentidadeForm';
import styles from './Consentimento.module.scss';

const MENSAGEM_LINK_INVALIDO = 'Este link é inválido, expirou ou já foi utilizado.';

function statusHttp(erro: unknown): number | undefined {
  return isAxiosError(erro) ? erro.response?.status : undefined;
}

/**
 * Página PÚBLICA do termo de compartilhamento do histórico clínico:
 * 1. valida o link (sem revelar clínica, paciente ou termo);
 * 2. confirma CPF + data de nascimento;
 * 3. exibe o termo exato (versão preservada) e a clínica solicitante;
 * 4. registra o aceite ou a recusa somente após a ação explícita do paciente.
 */
export function ConsentimentoPage() {
  const { token = '' } = useParams<{ token: string }>();
  const [termo, setTermo] = useState<TermoConsentimentoApresentado | null>(null);
  const [decisao, setDecisao] = useState<DecisaoConsentimentoResponse | null>(null);
  const [linkInvalido, setLinkInvalido] = useState(false);

  const validacao = useQuery({
    queryKey: ['consentimento-link', token],
    queryFn: () => validarLinkConsentimento(token),
    retry: false,
    staleTime: Infinity,
  });

  const identidade = useMutation({
    mutationFn: verificarIdentidadeConsentimento,
    onSuccess: setTermo,
    onError: (erro) => {
      if (statusHttp(erro) === 404) setLinkInvalido(true);
    },
  });

  const decidir = useMutation({
    mutationFn: (tipo: 'aceitar' | 'recusar') => decidirConsentimento(tipo, token, termo?.comprovante ?? ''),
    onSuccess: setDecisao,
    onError: (erro) => {
      const status = statusHttp(erro);
      if (status === 404) setLinkInvalido(true);
      // Comprovante expirado: confirma a identidade novamente.
      if (status === 401) setTermo(null);
    },
  });

  function conteudo() {
    if (validacao.isLoading) return <p className={styles.texto}>Verificando o link...</p>;

    if (validacao.isError || linkInvalido) {
      return (
        <>
          <h1>Link indisponível</h1>
          <p className={styles.texto}>{MENSAGEM_LINK_INVALIDO}</p>
          <p className={styles.texto}>Se precisar, peça à clínica que envie uma nova solicitação.</p>
        </>
      );
    }

    if (decisao) {
      return decisao.status === 'ACEITO' ? (
        <>
          <h1>Autorização registrada</h1>
          <p className={styles.texto}>
            A clínica <strong>{termo?.clinicaSolicitante.nome}</strong> poderá consultar o seu histórico
            clínico. Enviamos para o seu e-mail um link para revogar esta autorização quando quiser.
          </p>
          {decisao.linkRevogacao && (
            <p className={styles.texto}>
              Guarde também este link de revogação:{' '}
              <a href={decisao.linkRevogacao} className={styles.link}>
                revogar autorização
              </a>
            </p>
          )}
        </>
      ) : (
        <>
          <h1>Recusa registrada</h1>
          <p className={styles.texto}>
            Nada foi compartilhado. A clínica verá apenas os registros feitos por ela mesma.
          </p>
        </>
      );
    }

    if (!termo) {
      return (
        <>
          <h1>Autorização de compartilhamento do histórico clínico</h1>
          <IdentidadeForm
            textoBotao="Continuar"
            enviando={identidade.isPending}
            erro={
              identidade.isError && statusHttp(identidade.error) !== 404
                ? mensagemErroApi(identidade.error, 'Não foi possível verificar seus dados.')
                : decidir.isError && statusHttp(decidir.error) === 401
                  ? 'Sua verificação expirou. Confirme seus dados novamente.'
                  : null
            }
            onConfirmar={(dados) => identidade.mutate({ token, ...dados })}
          />
        </>
      );
    }

    return (
      <>
        <h1>{termo.termo.titulo}</h1>
        <div className={styles.destaque}>
          Ao aceitar, a clínica <strong>{termo.clinicaSolicitante.nome}</strong> poderá consultar{' '}
          <strong>todo o seu histórico clínico</strong>, inclusive os registros feitos em outras clínicas.
        </div>
        <div className={styles.termo}>{termo.termo.conteudo}</div>
        <p className={styles.versao}>Versão {termo.termo.versao} do termo</p>
        {decidir.isError && statusHttp(decidir.error) !== 404 && statusHttp(decidir.error) !== 401 && (
          <div className={styles.erro}>{mensagemErroApi(decidir.error, 'Não foi possível registrar sua decisão.')}</div>
        )}
        <div className={styles.acoes}>
          <button
            type="button"
            className={styles.botaoSecundario}
            disabled={decidir.isPending}
            onClick={() => decidir.mutate('recusar')}
          >
            Recusar
          </button>
          <button
            type="button"
            className={styles.botaoPrimario}
            disabled={decidir.isPending}
            onClick={() => decidir.mutate('aceitar')}
          >
            Aceitar e autorizar
          </button>
        </div>
      </>
    );
  }

  return (
    <main className={styles.pagina}>
      <section className={styles.cartao}>{conteudo()}</section>
    </main>
  );
}
