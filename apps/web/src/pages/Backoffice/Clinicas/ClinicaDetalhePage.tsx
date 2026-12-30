import { useState, type ReactNode } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import {
  CHAVES_COTA,
  CHAVES_RECURSO,
  ROTULOS_COTA,
  ROTULOS_RECURSO,
  type ClinicaDetalheBackoffice,
  type ContadoresClinicaBackoffice,
} from '@nutricao/shared';
import { LoadingError } from '@/components/Loading/LoadingError';
import { Skeleton } from '@/components/Loading/Skeleton';
import { formatarDataBR } from '@/pages/Configuracoes/MeuPlano/formatosPlano';
import { mensagemErroApi } from '@/services/mensagemErroApi';
import { rotuloPerfil } from '@/utils/perfil';
import { acaoDoVinculo, destinosDaTransferencia, type AcaoClinica } from './acoesClinica';
import { ModalAcaoClinica } from './ModalAcaoClinica';
import { ROTULOS_MOTIVO_INATIVACAO, ROTULOS_STATUS_ASSINATURA, ROTULOS_TIPO_CLINICA } from './rotulosClinica';
import { SeloSituacao } from './SeloSituacao';
import { useClinica } from './useClinicas';
import styles from './Clinicas.module.scss';

const ROTULOS_CONTADORES: Record<keyof ContadoresClinicaBackoffice, string> = {
  pacientesAtivos: 'Pacientes ativos',
  pacientesInativos: 'Pacientes inativos',
  agendamentos: 'Agendamentos',
  planosAlimentares: 'Planos alimentares',
  modelosPlanoAlimentar: 'Modelos de plano',
  questionariosAtivos: 'Questionários ativos',
};
const CONTADORES = Object.keys(ROTULOS_CONTADORES) as (keyof ContadoresClinicaBackoffice)[];

type AoEscolherAcao = (acao: AcaoClinica) => void;

export function ClinicaDetalhePage() {
  const { clinicaId = '' } = useParams();
  // Outra clínica é outra tela: um modal aberto não pode passar de uma para a outra.
  return <DetalheDaClinica key={clinicaId} clinicaId={clinicaId} />;
}

function DetalheDaClinica({ clinicaId }: { clinicaId: string }) {
  const { state } = useLocation();
  const { data: clinica, error, isFetching, refetch } = useClinica(clinicaId);
  const [acao, setAcao] = useState<AcaoClinica | null>(null);

  function conteudo() {
    // Com a clínica já na tela, uma releitura que falha não a esconde: avisa, porque uma ação pode
    // ter sido gravada sem aparecer aqui.
    if (clinica) {
      return (
        <>
          {error && (
            <div className={styles.aviso} role="alert">
              <p>Não foi possível atualizar a clínica. Os dados abaixo podem estar desatualizados.</p>
              <button type="button" className={styles.botao} onClick={() => refetch()} disabled={isFetching}>
                Tentar novamente
              </button>
            </div>
          )}
          <Cabecalho clinica={clinica} onAcao={setAcao} />
          <Cadastro clinica={clinica} />
          <Uso clinica={clinica} />
          <Equipe clinica={clinica} onAcao={setAcao} />
          {acao && <ModalAcaoClinica clinica={clinica} acao={acao} onFechar={() => setAcao(null)} />}
        </>
      );
    }
    if (error) {
      return (
        <LoadingError
          message={mensagemErroApi(error, 'Não foi possível carregar a clínica.')}
          onRetry={() => refetch()}
        />
      );
    }
    return <Skeleton height={320} />;
  }

  return (
    <div className={styles.pagina}>
      <Link className={styles.link} to={`/backoffice/clinicas${state?.filtros ?? ''}`}>
        ← Clínicas
      </Link>
      {conteudo()}
    </div>
  );
}

function Cabecalho({ clinica, onAcao }: { clinica: ClinicaDetalheBackoffice; onAcao: AoEscolherAcao }) {
  return (
    <header className={styles.cabecalho}>
      <div>
        <h1>{clinica.nome}</h1>
        <SeloSituacao ativa={clinica.ativa} rotulo={clinica.ativa ? 'Ativa' : 'Suspensa'} />
      </div>
      {clinica.ativa ? (
        <button type="button" className={styles.botaoPerigo} onClick={() => onAcao({ tipo: 'SUSPENDER_CLINICA' })}>
          Suspender clínica
        </button>
      ) : (
        <button type="button" className={styles.botao} onClick={() => onAcao({ tipo: 'REATIVAR_CLINICA' })}>
          Reativar clínica
        </button>
      )}
    </header>
  );
}

function Dado({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div>
      <dt>{rotulo}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Cadastro({ clinica }: { clinica: ClinicaDetalheBackoffice }) {
  const { proprietario } = clinica;
  return (
    <section className={styles.secao}>
      <h2>Cadastro</h2>
      <dl className={styles.dados}>
        <Dado rotulo="Tipo">{ROTULOS_TIPO_CLINICA[clinica.tipo]}</Dado>
        <Dado rotulo="CNPJ">{clinica.cnpj || '—'}</Dado>
        <Dado rotulo="Telefone">{clinica.telefone || '—'}</Dado>
        <Dado rotulo="E-mail">{clinica.email || '—'}</Dado>
        <Dado rotulo="Endereço">{clinica.endereco || '—'}</Dado>
        <Dado rotulo="Criada em">{formatarDataBR(clinica.criadoEm)}</Dado>
        <Dado rotulo="Proprietário">{proprietario ? `${proprietario.nome} (${proprietario.email})` : '—'}</Dado>
        <Dado rotulo="Plano">{clinica.plano.nome}</Dado>
        <Dado rotulo="Assinatura">{ROTULOS_STATUS_ASSINATURA[clinica.status]}</Dado>
      </dl>
    </section>
  );
}

function Uso({ clinica: { contadores, limites } }: { clinica: ClinicaDetalheBackoffice }) {
  return (
    <div className={styles.colunas}>
      <section className={styles.secao}>
        <h2>Uso das cotas</h2>
        <ul className={styles.lista}>
          {Object.values(CHAVES_COTA).map((chave) => (
            <li key={chave}>
              <span>{ROTULOS_COTA[chave]}</span>
              <span>{`${limites.quotas[chave].uso} / ${limites.quotas[chave].limite ?? 'Ilimitado'}`}</span>
            </li>
          ))}
          {Object.values(CHAVES_RECURSO).map((chave) => (
            <li key={chave}>
              <span>{ROTULOS_RECURSO[chave]}</span>
              <span>{limites.features[chave] ? 'Incluído' : 'Não incluído'}</span>
            </li>
          ))}
        </ul>
      </section>
      <section className={styles.secao}>
        <h2>Contadores</h2>
        <ul className={styles.lista}>
          {CONTADORES.map((chave) => (
            <li key={chave}>
              <span>{ROTULOS_CONTADORES[chave]}</span>
              <span>{contadores[chave]}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Equipe({ clinica, onAcao }: { clinica: ClinicaDetalheBackoffice; onAcao: AoEscolherAcao }) {
  const podeTransferir = destinosDaTransferencia(clinica.equipe).length > 0;

  return (
    <section className={styles.secao}>
      <div className={styles.cabecalho}>
        <h2>Equipe</h2>
        {podeTransferir && (
          <button type="button" className={styles.botao} onClick={() => onAcao({ tipo: 'TRANSFERIR_PROPRIEDADE' })}>
            Transferir propriedade
          </button>
        )}
      </div>
      <div className={styles.tabelaContainer}>
        <table className={styles.tabela}>
          <thead>
            <tr>
              <th>Pessoa</th>
              <th>Perfil</th>
              <th>Situação</th>
              <th>Ação</th>
            </tr>
          </thead>
          <tbody>
            {clinica.equipe.map((membro) => {
              const acao = acaoDoVinculo(membro, clinica.tipo);
              return (
                <tr key={membro.usuarioId} data-usuario={membro.usuarioId}>
                  <td>
                    {membro.nome}
                    <small>{membro.email}</small>
                  </td>
                  <td>{rotuloPerfil(membro.perfil)}</td>
                  <td>
                    <SeloSituacao
                      ativa={membro.status === 'ATIVO'}
                      rotulo={membro.status === 'ATIVO' ? 'Ativo' : 'Inativo'}
                    />
                    {membro.motivoInativacao && membro.inativadoEm && (
                      <small>
                        {ROTULOS_MOTIVO_INATIVACAO[membro.motivoInativacao]}, em {formatarDataBR(membro.inativadoEm)}
                      </small>
                    )}
                  </td>
                  <td>
                    {acao && (
                      <button
                        type="button"
                        className={styles.botao}
                        onClick={() => onAcao({ tipo: `${acao}_VINCULO`, membro })}
                      >
                        {acao === 'INATIVAR' ? 'Inativar' : 'Reativar'}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
