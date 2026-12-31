import { useState } from 'react';
import type { AssinaturaBackoffice, ClinicaDetalheBackoffice } from '@nutricao/shared';
import { LoadingError } from '@/components/Loading/LoadingError';
import { Skeleton } from '@/components/Loading/Skeleton';
import { formatarCentavos, formatarDataBR } from '@/pages/Configuracoes/MeuPlano/formatosPlano';
import { mensagemErroApi } from '@/services/mensagemErroApi';
import { AvisoDesatualizado } from '../AvisoDesatualizado';
import { Dado } from '../Dado';
import { ROTULOS_STATUS_ASSINATURA } from '../rotulosClinica';
import { useAssinatura, useCatalogo, useCortesias } from '../useClinicas';
import { descreverResultado } from './descricoesAssinatura';
import { ModalTrocarAssinatura } from './ModalTrocarAssinatura';
import { descreverAdicional, estadoAtual, totalMensalCentavos, type EstadoAssinatura } from './resumoAssinatura';
import styles from '../Clinicas.module.scss';

const AVISO_CONFLITO =
  'Nada foi salvo: a assinatura ou o catálogo mudou enquanto você editava. Confira os dados recarregados abaixo e refaça a alteração.';

export function SecaoAssinatura({ clinica }: { clinica: ClinicaDetalheBackoffice }) {
  const assinatura = useAssinatura(clinica.id);
  const catalogo = useCatalogo();
  // O limite de assentos depois da troca depende das cortesias.
  const cortesias = useCortesias(clinica.id);
  /** A assinatura como estava ao abrir o modal: uma releitura no meio não muda a versão enviada. */
  const [editando, setEditando] = useState<AssinaturaBackoffice | null>(null);
  const [aviso, setAviso] = useState<string[]>([]);

  const consultas = [assinatura, catalogo, cortesias];
  const comErro = consultas.filter((c) => c.error);
  const relendo = consultas.some((c) => c.isFetching);
  const tentarDeNovo = () => comErro.forEach((c) => void c.refetch());

  function conteudo() {
    if (!assinatura.data || !catalogo.data || !cortesias.data) {
      if (comErro.length === 0) return <Skeleton height={160} />;
      const mensagem = mensagemErroApi(comErro[0].error, 'Não foi possível carregar a assinatura.');
      return <LoadingError message={mensagem} onRetry={tentarDeNovo} />;
    }
    return (
      <>
        {comErro.length > 0 && <AvisoDesatualizado oQue="a assinatura" pendente={relendo} onTentar={tentarDeNovo} />}
        <DadosDaAssinatura assinatura={assinatura.data} estado={estadoAtual(assinatura.data, catalogo.data)} />
        {editando && (
          <ModalTrocarAssinatura
            clinica={clinica}
            assinatura={editando}
            catalogo={catalogo.data}
            cortesias={cortesias.data}
            onSalvo={(resultado) => {
              setEditando(null);
              setAviso(descreverResultado(resultado));
            }}
            onConflito={() => {
              setEditando(null);
              setAviso([AVISO_CONFLITO]);
            }}
            onFechar={() => setEditando(null)}
          />
        )}
      </>
    );
  }

  return (
    <section className={styles.secao}>
      <div className={styles.cabecalho}>
        <h2>Assinatura</h2>
        {assinatura.data && catalogo.data && cortesias.data && (
          <button
            type="button"
            className={styles.botao}
            // Editar sobre dados que estão sendo relidos só levaria a um 409.
            disabled={relendo}
            onClick={() => {
              setAviso([]);
              setEditando(assinatura.data);
            }}
          >
            Editar assinatura
          </button>
        )}
      </div>
      {aviso.length > 0 && (
        <div className={styles.aviso} role="status">
          <div>
            {aviso.map((texto) => (
              <p key={texto}>{texto}</p>
            ))}
          </div>
        </div>
      )}
      {conteudo()}
    </section>
  );
}

function DadosDaAssinatura({ assinatura, estado }: { assinatura: AssinaturaBackoffice; estado: EstadoAssinatura }) {
  const { proximoVencimento, toleranciaAte } = assinatura;
  return (
    <>
      <dl className={styles.dados}>
        <Dado rotulo="Plano contratado">{estado.planoNome}</Dado>
        <Dado rotulo="Situação">{ROTULOS_STATUS_ASSINATURA[estado.status]}</Dado>
        <Dado rotulo="Preço do plano">{formatarCentavos(estado.precoPlanoCentavos)}</Dado>
        <Dado rotulo="Total mensal">{formatarCentavos(totalMensalCentavos(estado))}</Dado>
        <Dado rotulo="Dia de vencimento">{estado.diaVencimento ?? '—'}</Dado>
        <Dado rotulo="Próximo vencimento">
          {estado.diaVencimento !== null && proximoVencimento ? formatarDataBR(proximoVencimento) : '—'}
        </Dado>
        {toleranciaAte && <Dado rotulo="Tolerância até">{formatarDataBR(toleranciaAte)}</Dado>}
      </dl>
      {estado.adicionais.length > 0 && (
        <ul className={styles.lista}>
          {estado.adicionais.map((adicional) => (
            <li key={adicional.codigo}>
              <span>{adicional.nome}</span>
              <span>{descreverAdicional(adicional)}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
