import { useQuery } from '@tanstack/react-query';
import { HugeiconsIcon } from '@hugeicons/react';
import { ArrowRight01Icon, Building04Icon, Logout01Icon } from '@hugeicons/core-free-icons';
import type { ClinicaDisponivel, Perfil, TipoClinica } from '@nutricao/shared';
import { listarClinicasDisponiveis } from '@/services/auth';
import { mensagemErroApi } from '@/services/api';
import { useLogout, useSelecionarClinica } from '@/hooks/useAuth';
import { Skeleton } from '@/components/Loading/Skeleton';
import { LoadingError } from '@/components/Loading/LoadingError';
import { EmptyState } from '@/components/Loading/EmptyState';
import styles from './SelecionarClinicaPage.module.scss';

const perfilLabel: Record<Perfil, string> = {
  PROPRIETARIO: 'Proprietário',
  ADMIN: 'Administrador',
  NUTRICIONISTA: 'Nutricionista',
  SECRETARIA: 'Secretária',
};

const tipoLabel: Record<TipoClinica, string> = {
  CLINICA: 'Clínica',
  AUTONOMO: 'Consultório',
};

function iniciais(nome: string): string {
  return nome
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((parte) => parte[0])
    .join('')
    .toUpperCase();
}

/**
 * Exibida SEMPRE após o login (mesmo com uma única clínica). Lista as clínicas em
 * que o usuário possui vínculo válido, segundo a API, e define a clínica ativa.
 */
export function SelecionarClinicaPage() {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['sessao', 'clinicas-disponiveis'],
    queryFn: listarClinicasDisponiveis,
    staleTime: 0,
  });
  const selecionar = useSelecionarClinica();
  const { mutate: sair, isPending: saindo } = useLogout();

  const clinicaEmSelecao = selecionar.isPending ? selecionar.variables?.clinicaId : undefined;

  function renderConteudo() {
    if (isLoading) {
      return (
        <ul className={styles.lista} aria-busy="true" aria-label="Carregando clínicas">
          {[0, 1].map((i) => (
            <li key={i} className={styles.itemCarregando}>
              <Skeleton width={44} height={44} borderRadius={10} />
              <div className={styles.textoCarregando}>
                <Skeleton width="60%" height={14} />
                <Skeleton width="40%" height={12} />
              </div>
            </li>
          ))}
        </ul>
      );
    }

    if (isError || !data) {
      return <LoadingError message="Não foi possível carregar suas clínicas." onRetry={() => refetch()} />;
    }

    if (data.clinicas.length === 0) {
      return (
        <EmptyState
          icon={Building04Icon}
          title="Nenhuma clínica disponível"
          description="Seu usuário não possui vínculo ativo com nenhuma clínica. Procure o administrador da clínica."
        />
      );
    }

    return (
      <ul className={styles.lista}>
        {data.clinicas.map((clinica: ClinicaDisponivel) => {
          const entrando = clinicaEmSelecao === clinica.clinicaId;
          return (
            <li key={clinica.clinicaId}>
              <button
                type="button"
                className={styles.clinica}
                onClick={() => selecionar.mutate(clinica)}
                disabled={selecionar.isPending}
                aria-busy={entrando}
              >
                <span className={styles.avatar} aria-hidden="true">
                  {clinica.logomarca ? (
                    <img src={clinica.logomarca} alt="" className={styles.logo} />
                  ) : (
                    iniciais(clinica.nome)
                  )}
                </span>
                <span className={styles.info}>
                  <span className={styles.nome}>{clinica.nome}</span>
                  <span className={styles.meta}>
                    {perfilLabel[clinica.perfil]} · {tipoLabel[clinica.tipoClinica]}
                  </span>
                </span>
                {entrando ? (
                  <span className={styles.entrando}>Entrando...</span>
                ) : (
                  <HugeiconsIcon icon={ArrowRight01Icon} size={18} className={styles.seta} />
                )}
              </button>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <main className={styles.container}>
      <section className={styles.card} aria-labelledby="selecionar-clinica-titulo">
        <p className={styles.marca}>NutriSaaS</p>
        <h1 id="selecionar-clinica-titulo" className={styles.title}>
          Selecione a clínica
        </h1>
        <p className={styles.subtitle}>
          {data?.usuario.nome ? `Olá, ${data.usuario.nome}. ` : ''}
          Escolha em qual clínica deseja trabalhar agora.
        </p>

        {selecionar.isError && (
          <div className={styles.apiError} role="alert">
            {mensagemErroApi(selecionar.error, 'Não foi possível acessar a clínica selecionada.')}
          </div>
        )}

        {renderConteudo()}

        <button type="button" className={styles.sairBtn} onClick={() => sair()} disabled={saindo}>
          <HugeiconsIcon icon={Logout01Icon} size={16} />
          {saindo ? 'Saindo...' : 'Sair da conta'}
        </button>
      </section>
    </main>
  );
}
