import { useState } from 'react';
import type { ClinicaDetalheBackoffice, CortesiaBackoffice } from '@nutricao/shared';
import { LoadingError } from '@/components/Loading/LoadingError';
import { Skeleton } from '@/components/Loading/Skeleton';
import { formatarDataBR } from '@/pages/Configuracoes/MeuPlano/formatosPlano';
import { mensagemErroApi } from '@/services/mensagemErroApi';
import { AvisoDesatualizado } from '../AvisoDesatualizado';
import { SeloSituacao } from '../SeloSituacao';
import { useCortesias } from '../useClinicas';
import { descreverBeneficios, vigentesPrimeiro } from './cortesias';
import { ModalConcederCortesia, ModalEncerrarCortesia, ModalPrazoCortesia } from './ModaisCortesia';
import styles from '../Clinicas.module.scss';

type AcaoCortesia = { tipo: 'CONCEDER' } | { tipo: 'MUDAR_PRAZO' | 'ENCERRAR'; cortesia: CortesiaBackoffice };

export function SecaoCortesias({ clinica }: { clinica: ClinicaDetalheBackoffice }) {
  const { data: cortesias, error, isFetching, refetch } = useCortesias(clinica.id);
  const [acao, setAcao] = useState<AcaoCortesia | null>(null);

  function modal(lista: CortesiaBackoffice[]) {
    if (!acao) return null;
    const comuns = { clinica, onFechar: () => setAcao(null) };
    if (acao.tipo === 'CONCEDER') return <ModalConcederCortesia {...comuns} cortesias={lista} />;
    if (acao.tipo === 'MUDAR_PRAZO') return <ModalPrazoCortesia {...comuns} cortesia={acao.cortesia} />;
    return <ModalEncerrarCortesia {...comuns} cortesias={lista} cortesia={acao.cortesia} />;
  }

  function conteudo() {
    if (!cortesias) {
      if (!error) return <Skeleton height={120} />;
      return (
        <LoadingError
          message={mensagemErroApi(error, 'Não foi possível carregar as cortesias.')}
          onRetry={() => refetch()}
        />
      );
    }
    return (
      <>
        {error && <AvisoDesatualizado oQue="as cortesias" pendente={isFetching} onTentar={() => refetch()} />}
        {cortesias.length === 0 ? <p>Nenhuma cortesia concedida.</p> : <TabelaCortesias cortesias={cortesias} onAcao={setAcao} />}
        {modal(cortesias)}
      </>
    );
  }

  return (
    <section className={styles.secao}>
      <div className={styles.cabecalho}>
        <h2>Cortesias</h2>
        {cortesias && (
          <button type="button" className={styles.botao} onClick={() => setAcao({ tipo: 'CONCEDER' })}>
            Conceder cortesia
          </button>
        )}
      </div>
      {conteudo()}
    </section>
  );
}

function TabelaCortesias({
  cortesias,
  onAcao,
}: {
  cortesias: CortesiaBackoffice[];
  onAcao: (acao: AcaoCortesia) => void;
}) {
  return (
    <div className={styles.tabelaContainer}>
      <table className={styles.tabela}>
        <thead>
          <tr>
            <th>Benefício</th>
            <th>Situação</th>
            <th>Prazo</th>
            <th>Concedida</th>
            <th>Ação</th>
          </tr>
        </thead>
        <tbody>
          {vigentesPrimeiro(cortesias).map((cortesia) => {
            const { id, vigente, validoAte, motivo, criadoEm, criadoPor } = cortesia;
            return (
              <tr key={id} data-cortesia={id}>
                <td>
                  {descreverBeneficios(cortesia).map((beneficio) => (
                    <div key={beneficio}>{beneficio}</div>
                  ))}
                  <small>{motivo}</small>
                </td>
                <td>
                  <SeloSituacao ativa={vigente} rotulo={vigente ? 'Vigente' : 'Encerrada'} />
                </td>
                <td>{validoAte ? `${vigente ? 'Até' : 'Terminou em'} ${formatarDataBR(validoAte)}` : 'Sem prazo'}</td>
                <td>
                  {formatarDataBR(criadoEm)}
                  {criadoPor && <small>por {criadoPor}</small>}
                </td>
                <td>
                  {vigente && (
                    <div className={styles.acoesLinha}>
                      <button
                        type="button"
                        className={styles.botao}
                        onClick={() => onAcao({ tipo: 'MUDAR_PRAZO', cortesia })}
                      >
                        Mudar prazo
                      </button>
                      <button type="button" className={styles.botao} onClick={() => onAcao({ tipo: 'ENCERRAR', cortesia })}>
                        Encerrar
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
