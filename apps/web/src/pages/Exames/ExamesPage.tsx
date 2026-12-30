import { useState, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  TestTubeIcon,
  PlusSignIcon,
  PencilEdit01Icon,
  Delete02Icon,
  Search01Icon,
} from '@hugeicons/core-free-icons';
import {
  listarExamesBase,
  criarExameBase,
  editarExameBase,
  excluirExameBase,
} from '@/services/exames';
import { useDebounce } from '@/hooks/useDebounce';
import type { CreateExameBaseInput } from '@nutricao/shared';
import styles from './ExamesPage.module.scss';
import { Skeleton } from '@/components/Loading/Skeleton';
import { useAuthStore } from '@/stores/authStore';
import { podeEscreverExameBase, podeExcluirExameBase } from '@/pages/Configuracoes/ExamesBase/permissoesExamesBase';

function normalizeText(str: string): string {
  return (str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

type Tab = 'base' | 'meus';

interface ExameBase {
  id: string;
  codigo: string;
  nome: string;
  valorMinimo: number | null;
  valorMaximo: number | null;
  unidade: string | null;
  isBase: boolean;
}

export function ExamesPage() {
  const [tab, setTab] = useState<Tab>('base');
  const [busca, setBusca] = useState('');
  const buscaDebounced = useDebounce(busca, 300);
  const isDebouncing = busca !== buscaDebounced;
  const [formAberto, setFormAberto] = useState(false);
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const { data: examesBase = [], isLoading: loadingBase, isFetching: fetchingBase } = useQuery<ExameBase[]>({
    queryKey: ['exames-page', 'base'],
    queryFn: () => listarExamesBase('base'),
  });

  const { data: meusExames = [], isLoading: loadingMeus, isFetching: fetchingMeus } = useQuery<ExameBase[]>({
    queryKey: ['exames-page', 'custom'],
    queryFn: () => listarExamesBase('custom'),
  });

  const { register, handleSubmit, reset } = useForm<CreateExameBaseInput>();

  const mutation = useMutation({
    mutationFn: async (data: CreateExameBaseInput) => {
      const payload = {
        ...data,
        valorMinimo: data.valorMinimo ? Number(data.valorMinimo) : undefined,
        valorMaximo: data.valorMaximo ? Number(data.valorMaximo) : undefined,
      };
      if (editandoId) return editarExameBase(editandoId, payload);
      return criarExameBase(payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['exames-page'] });
      queryClient.invalidateQueries({ queryKey: ['exames-base'] });
      fecharForm();
    },
  });

  const perfil = useAuthStore((st) => st.user?.perfil);
  // A aba "Meus exames" só oferece o que a API aceita (SAASN-216 e SAASN-229): a SECRETARIA
  // só consulta; criar e editar são do PROPRIETARIO, ADMIN e NUTRICIONISTA; excluir, da gestão.
  const podeExcluir = podeExcluirExameBase(perfil);
  const podeEscrever = podeEscreverExameBase(perfil);

  const excluirMutation = useMutation({
    mutationFn: (id: string) => excluirExameBase(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['exames-page'] });
      queryClient.invalidateQueries({ queryKey: ['exames-base'] });
    },
  });

  const listaAtual = tab === 'base' ? examesBase : meusExames;
  const isLoading = tab === 'base' ? loadingBase : loadingMeus;
  const isFetching = tab === 'base' ? fetchingBase : fetchingMeus;
  const isSearching = isDebouncing || isLoading || isFetching;

  const examesFiltrados = useMemo(() => {
    if (!buscaDebounced.trim()) return listaAtual;
    const termo = normalizeText(buscaDebounced.trim());
    return listaAtual.filter(
      (ex) =>
        normalizeText(ex.nome).includes(termo) ||
        normalizeText(ex.codigo).includes(termo)
    );
  }, [listaAtual, buscaDebounced]);

  function fecharForm() {
    setFormAberto(false);
    setEditandoId(null);
    reset({ codigo: '', nome: '', valorMinimo: undefined, valorMaximo: undefined, unidade: '' });
  }

  function editar(ex: ExameBase) {
    setEditandoId(ex.id);
    reset({
      codigo: ex.codigo,
      nome: ex.nome,
      valorMinimo: ex.valorMinimo ?? undefined,
      valorMaximo: ex.valorMaximo ?? undefined,
      unidade: ex.unidade || '',
    });
    setFormAberto(true);
  }

  const isMeus = tab === 'meus';
  const exibirAcoes = isMeus && (podeEscrever || podeExcluir);

  return (
    <div className={styles.page}>
      {/* Tabs */}
      <div className={styles.tabs}>
        <button
          className={`${styles.tab} ${tab === 'base' ? styles.active : ''}`}
          onClick={() => { setTab('base'); setBusca(''); fecharForm(); }}
        >
          Exames Base
          <span className={styles.tabCount}>{examesBase.length}</span>
        </button>
        <button
          className={`${styles.tab} ${tab === 'meus' ? styles.active : ''}`}
          onClick={() => { setTab('meus'); setBusca(''); fecharForm(); }}
        >
          Meus Exames
          {meusExames.length > 0 && (
            <span className={styles.tabCount}>{meusExames.length}</span>
          )}
        </button>
      </div>

      {/* Toolbar */}
      <div className={styles.toolbar}>
        <div className={styles.searchWrapper}>
          <span className={styles.searchIcon}>
            <HugeiconsIcon icon={Search01Icon} size={16} strokeWidth={2} />
          </span>
          <input
            className={styles.searchInput}
            type="text"
            placeholder={isMeus ? 'Buscar nos meus exames...' : 'Buscar por nome ou código TUSS...'}
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
          />
        </div>

        {isMeus && podeEscrever && (
          <button className={styles.addBtn} onClick={() => { fecharForm(); setFormAberto(true); }}>
            <HugeiconsIcon icon={PlusSignIcon} size={16} strokeWidth={2} />
            Novo Exame
          </button>
        )}
      </div>

      {/* Form (Meus Exames only) */}
      {isMeus && formAberto && (
        <div className={styles.formCard}>
          <p className={styles.formTitle}>
            {editandoId ? 'Editar Exame' : 'Novo Exame Personalizado'}
          </p>
          <form onSubmit={handleSubmit((data) => mutation.mutate(data))}>
            <div className={styles.formGrid}>
              <div className={styles.field}>
                <label>Código</label>
                <input {...register('codigo')} placeholder="Ex: BIOIMP" />
              </div>
              <div className={styles.field}>
                <label>Nome</label>
                <input {...register('nome')} placeholder="Ex: Bioimpedância" />
              </div>
              <div className={styles.field}>
                <label>Valor Mínimo</label>
                <input type="number" step="0.01" {...register('valorMinimo')} placeholder="0.00" />
              </div>
              <div className={styles.field}>
                <label>Valor Máximo</label>
                <input type="number" step="0.01" {...register('valorMaximo')} placeholder="0.00" />
              </div>
              <div className={styles.field}>
                <label>Unidade</label>
                <input {...register('unidade')} placeholder="Ex: %" />
              </div>
            </div>
            <div className={styles.formActions}>
              <button type="button" className={styles.cancelBtn} onClick={fecharForm}>Cancelar</button>
              <button type="submit" className={styles.submitBtn} disabled={mutation.isPending}>
                {mutation.isPending ? 'Salvando...' : editandoId ? 'Salvar' : 'Cadastrar'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Content */}
      {isSearching ? (
        <div className={styles.tableCard}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>{isMeus ? 'Código' : 'Código TUSS'}</th>
                <th>Nome</th>
                <th>Valor Mín</th>
                <th>Valor Máx</th>
                <th>Unidade</th>
                {exibirAcoes && <th>Ações</th>}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: 6 }).map((_, i) => (
                <tr key={i}>
                  <td data-label="Código" className={styles.codeCell}>
                    <Skeleton width={i % 2 === 0 ? "70px" : "50px"} height={16} borderRadius={4} />
                  </td>
                  <td data-label="Nome">
                    <Skeleton width={i % 2 === 0 ? "75%" : "55%"} height={16} borderRadius={4} />
                  </td>
                  <td data-label="Min" className={styles.valueCell}>
                    <Skeleton width={35} height={16} borderRadius={4} />
                  </td>
                  <td data-label="Max" className={styles.valueCell}>
                    <Skeleton width={35} height={16} borderRadius={4} />
                  </td>
                  <td data-label="Unidade">
                    <Skeleton width={50} height={16} borderRadius={4} />
                  </td>
                  {exibirAcoes && (
                    <td data-label="Ações">
                      <div className={styles.actions}>
                        <Skeleton width={28} height={28} borderRadius={6} />
                        <Skeleton width={28} height={28} borderRadius={6} />
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : isMeus && meusExames.length === 0 && !busca.trim() && !formAberto ? (
        /* Empty state para Meus Exames */
        <div className={styles.tableCard}>
          <div className={styles.emptyState}>
            <div className={styles.emptyIcon}>
              <HugeiconsIcon icon={TestTubeIcon} size={48} strokeWidth={1.2} />
            </div>
            <h3 className={styles.emptyTitle}>Nenhum exame personalizado</h3>
            <p className={styles.emptyDesc}>
              Aqui você pode cadastrar exames específicos da sua clínica que não
              existem na tabela base TUSS. Por exemplo: bioimpedância, calorimetria
              indireta, testes de intolerância alimentar, entre outros.
            </p>
            {podeEscrever && (
              <button className={styles.emptyBtn} onClick={() => { fecharForm(); setFormAberto(true); }}>
                <HugeiconsIcon icon={PlusSignIcon} size={16} strokeWidth={2} />
                Criar Primeiro Exame
              </button>
            )}
          </div>
        </div>
      ) : examesFiltrados.length === 0 ? (
        <div className={styles.tableCard}>
          <div className={styles.empty}>
            <div className={styles.emptyIcon}>
              <HugeiconsIcon icon={Search01Icon} size={40} strokeWidth={1.5} />
            </div>
            <p>Nenhum exame encontrado para "{busca}"</p>
          </div>
        </div>
      ) : (
        <div className={styles.tableCard}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>{isMeus ? 'Código' : 'Código TUSS'}</th>
                <th>Nome</th>
                <th>Valor Mín</th>
                <th>Valor Máx</th>
                <th>Unidade</th>
                {exibirAcoes && <th>Ações</th>}
              </tr>
            </thead>
            <tbody>
              {examesFiltrados.map((ex) => (
                <tr key={ex.id}>
                  <td data-label="Código" className={styles.codeCell}>{ex.codigo}</td>
                  <td data-label="Nome">{ex.nome}</td>
                  <td data-label="Min" className={styles.valueCell}>
                    {ex.valorMinimo != null ? ex.valorMinimo : '-'}
                  </td>
                  <td data-label="Max" className={styles.valueCell}>
                    {ex.valorMaximo != null ? ex.valorMaximo : '-'}
                  </td>
                  <td data-label="Unidade">
                    {ex.unidade ? (
                      <span className={styles.unitBadge}>{ex.unidade}</span>
                    ) : '-'}
                  </td>
                  {exibirAcoes && (
                    <td data-label="Ações">
                      <div className={styles.actions}>
                        {podeEscrever && (
                          <button className={styles.actionBtn} onClick={() => editar(ex)} title="Editar">
                            <HugeiconsIcon icon={PencilEdit01Icon} size={16} strokeWidth={2} />
                          </button>
                        )}
                        {podeExcluir && (
                          <button
                            className={`${styles.actionBtn} ${styles.danger}`}
                            onClick={() => { if (confirm('Excluir exame?')) excluirMutation.mutate(ex.id); }}
                            title="Excluir"
                          >
                            <HugeiconsIcon icon={Delete02Icon} size={16} strokeWidth={2} />
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          <div className={styles.footer}>
            <span>
              {examesFiltrados.length} {examesFiltrados.length === 1 ? 'exame' : 'exames'}
              {busca.trim() ? ` encontrado${examesFiltrados.length !== 1 ? 's' : ''}` : ''}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
