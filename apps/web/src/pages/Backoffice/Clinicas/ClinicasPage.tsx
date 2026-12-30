import { Link, useLocation } from 'react-router-dom';
import { StatusAssinatura, type ClinicaBackoffice } from '@nutricao/shared';
import { EmptyState } from '@/components/Loading/EmptyState';
import { LoadingError } from '@/components/Loading/LoadingError';
import { SkeletonTable } from '@/components/Loading/skeletons/SkeletonTable';
import { formatarDataBR } from '@/pages/Configuracoes/MeuPlano/formatosPlano';
import { mensagemErroApi } from '@/services/mensagemErroApi';
import { ROTULOS_STATUS_ASSINATURA } from './rotulosClinica';
import { SeloSituacao } from './SeloSituacao';
import { useCatalogo, useClinicas } from './useClinicas';
import { useFiltrosClinicas } from './useFiltrosClinicas';
import styles from './Clinicas.module.scss';

export function ClinicasPage() {
  const controle = useFiltrosClinicas();
  const { filtros, filtrar } = controle;
  const { data, error, isPlaceholderData, refetch } = useClinicas(filtros);

  function conteudo() {
    if (error) {
      return (
        <LoadingError
          message={mensagemErroApi(error, 'Não foi possível carregar as clínicas.')}
          onRetry={() => refetch()}
        />
      );
    }
    // A lista vazia do filtro anterior não diz nada sobre o filtro que está carregando.
    if (!data || (isPlaceholderData && data.total === 0)) return <SkeletonTable />;
    if (data.total === 0) return <EmptyState title="Nenhuma clínica encontrada" />;
    return (
      <div className={isPlaceholderData ? styles.atualizando : undefined} aria-busy={isPlaceholderData}>
        {data.data.length > 0 ? (
          <TabelaClinicas clinicas={data.data} />
        ) : (
          <EmptyState title="Não há clínicas nesta página" />
        )}
        <Paginacao
          pagina={filtros.page}
          totalPaginas={data.totalPages}
          total={data.total}
          onMudar={(page) => filtrar({ page })}
        />
      </div>
    );
  }

  return (
    <div className={styles.pagina}>
      <h1>Clínicas</h1>
      <Filtros {...controle} />
      {conteudo()}
    </div>
  );
}

function Filtros({ filtros, filtrar, textoBusca, setTextoBusca }: ReturnType<typeof useFiltrosClinicas>) {
  const { data: catalogo } = useCatalogo();
  const planos = catalogo?.planos ?? [];
  const planoForaDaLista = filtros.planoCodigo && !planos.some((p) => p.codigo === filtros.planoCodigo);

  return (
    <div className={styles.filtros}>
      <input
        type="search"
        className={styles.busca}
        value={textoBusca}
        onChange={(e) => setTextoBusca(e.target.value)}
        maxLength={100}
        placeholder="Nome, CNPJ ou e-mail do proprietário"
        aria-label="Buscar clínica"
      />
      <select
        aria-label="Plano"
        value={filtros.planoCodigo ?? ''}
        onChange={(e) => filtrar({ planoCodigo: e.target.value || undefined })}
      >
        <option value="">Todos os planos</option>
        {/* Catálogo ainda carregando ou código desconhecido: o filtro da URL continua visível. */}
        {planoForaDaLista && <option value={filtros.planoCodigo}>{filtros.planoCodigo}</option>}
        {planos.map((plano) => (
          <option key={plano.codigo} value={plano.codigo}>
            {plano.nome}
          </option>
        ))}
      </select>
      <select
        aria-label="Status da assinatura"
        value={filtros.status ?? ''}
        onChange={(e) => filtrar({ status: (e.target.value || undefined) as StatusAssinatura | undefined })}
      >
        <option value="">Todos os status</option>
        {Object.values(StatusAssinatura).map((status) => (
          <option key={status} value={status}>
            {ROTULOS_STATUS_ASSINATURA[status]}
          </option>
        ))}
      </select>
      <select
        aria-label="Situação"
        value={filtros.ativa === undefined ? '' : String(filtros.ativa)}
        onChange={(e) => filtrar({ ativa: e.target.value === '' ? undefined : e.target.value === 'true' })}
      >
        <option value="">Ativas e suspensas</option>
        <option value="true">Só ativas</option>
        <option value="false">Só suspensas</option>
      </select>
    </div>
  );
}

function TabelaClinicas({ clinicas }: { clinicas: ClinicaBackoffice[] }) {
  // O detalhe usa a busca da URL para voltar à lista com os mesmos filtros.
  const { search } = useLocation();

  return (
    <div className={styles.tabelaContainer}>
      <table className={styles.tabela}>
        <thead>
          <tr>
            <th>Clínica</th>
            <th>Proprietário</th>
            <th>Plano</th>
            <th>Assinatura</th>
            <th>Situação</th>
            <th>Criada em</th>
          </tr>
        </thead>
        <tbody>
          {clinicas.map((clinica) => (
            <tr key={clinica.id}>
              <td>
                <Link className={styles.link} to={`/backoffice/clinicas/${clinica.id}`} state={{ filtros: search }}>
                  {clinica.nome}
                </Link>
                {clinica.cnpj && <small>{clinica.cnpj}</small>}
              </td>
              <td>
                {clinica.proprietario?.nome ?? '—'}
                {clinica.proprietario && <small>{clinica.proprietario.email}</small>}
              </td>
              <td>{clinica.plano.nome}</td>
              <td>{ROTULOS_STATUS_ASSINATURA[clinica.status]}</td>
              <td>
                <SeloSituacao ativa={clinica.ativa} rotulo={clinica.ativa ? 'Ativa' : 'Suspensa'} />
              </td>
              <td>{formatarDataBR(clinica.criadoEm)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface PaginacaoProps {
  pagina: number;
  totalPaginas: number;
  total: number;
  onMudar: (pagina: number) => void;
}

function Paginacao({ pagina, totalPaginas, total, onMudar }: PaginacaoProps) {
  return (
    <nav className={styles.paginacao} aria-label="Paginação">
      <span>{total === 1 ? '1 clínica' : `${total} clínicas`}</span>
      <div>
        {/* A URL pode pedir uma página além da última: "Anterior" volta para a última que existe. */}
        <button type="button" disabled={pagina <= 1} onClick={() => onMudar(Math.min(pagina - 1, totalPaginas))}>
          Anterior
        </button>
        <span>
          Página {pagina} de {totalPaginas}
        </span>
        <button type="button" disabled={pagina >= totalPaginas} onClick={() => onMudar(pagina + 1)}>
          Próxima
        </button>
      </div>
    </nav>
  );
}
