import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { PatternFormat } from 'react-number-format';
import { HugeiconsIcon } from '@hugeicons/react';
import { PlusSignIcon, PencilEdit01Icon, Delete02Icon } from '@hugeicons/core-free-icons';
import {
  listarUsuarios,
  criarUsuario,
  editarUsuario,
  excluirUsuario,
  type UsuarioDaClinica,
} from '@/services/usuario';
import { mensagemErroApi } from '@/services/api';
import type { CreateUsuarioInput, UpdateUsuarioInput } from '@nutricao/shared';
import { useAuthStore } from '@/stores/authStore';
import { perfisConcedidosPor, podeEditarUsuario, podeExcluirUsuario, podeTrocarPerfil } from './permissoesUsuarios';
import { estadoListagemUsuarios } from './listagemUsuarios';
import { LoadingError } from '@/components/Loading/LoadingError';
import {
  resolverFormularioUsuario,
  valoresEdicaoUsuario,
  valoresNovoUsuario,
  type ContextoFormularioUsuario,
  type FormularioUsuario,
} from './formularioUsuario';
import styles from '../ConfigPage.module.scss';

const perfilLabels: Record<string, { label: string; className: string }> = {
  PROPRIETARIO: { label: 'Proprietário', className: styles.proprietario },
  ADMIN: { label: 'Administrador', className: styles.admin },
  NUTRICIONISTA: { label: 'Nutricionista', className: styles.nutri },
  SECRETARIA: { label: 'Secretária', className: styles.secretaria },
};

export function UsuariosConfig() {
  const [formAberto, setFormAberto] = useState(false);
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const perfilLogado = useAuthStore((s) => s.user?.perfil);
  const usuarioLogadoId = useAuthStore((s) => s.user?.userId);
  const perfisPermitidos = perfisConcedidosPor(perfilLogado);

  const {
    data: usuarios = [],
    isLoading: carregandoUsuarios,
    isError: erroUsuarios,
    error: erroListagem,
    refetch: recarregarUsuarios,
  } = useQuery({
    queryKey: ['usuarios-config'],
    queryFn: () => listarUsuarios(),
  });
  const estadoListagem = estadoListagemUsuarios({
    carregando: carregandoUsuarios,
    erro: erroUsuarios,
    total: usuarios.length,
  });

  // O perfil só é exibido e enviado quando o ator pode trocá-lo (SAASN-200 e SAASN-201):
  // nunca na linha do proprietário nem na do próprio ADMIN.
  const usuarioEmEdicao = usuarios.find((u) => u.id === editandoId);
  const exibirCampoPerfil = !usuarioEmEdicao || podeTrocarPerfil(perfilLogado, usuarioEmEdicao.perfil);

  const {
    register,
    handleSubmit,
    reset,
    control,
    formState: { errors },
  } = useForm<FormularioUsuario, ContextoFormularioUsuario>({
    resolver: resolverFormularioUsuario,
    context: { modo: editandoId ? 'edicao' : 'criacao' },
    defaultValues: valoresNovoUsuario(perfisPermitidos),
  });

  // O resolver entrega os valores já validados pelo schema do modo (create/update).
  const mutation = useMutation({
    mutationFn: async (data: FormularioUsuario) => {
      if (editandoId) return editarUsuario(editandoId, data as UpdateUsuarioInput);
      return criarUsuario(data as CreateUsuarioInput);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['usuarios-config'] });
      fecharForm();
    },
  });

  const excluirMutation = useMutation({
    mutationFn: (id: string) => excluirUsuario(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['usuarios-config'] });
    },
  });

  function fecharForm() {
    setFormAberto(false);
    setEditandoId(null);
    mutation.reset();
    reset(valoresNovoUsuario(perfisPermitidos));
  }

  function editar(usuario: UsuarioDaClinica) {
    setEditandoId(usuario.id);
    mutation.reset();
    reset(valoresEdicaoUsuario(usuario, perfilLogado));
    setFormAberto(true);
  }

  return (
    <div>
      <div className={styles.header}>
        <h3>Usuários</h3>
        <button className={styles.addBtn} onClick={() => { fecharForm(); setFormAberto(true); }}>
          <HugeiconsIcon icon={PlusSignIcon} size={16} strokeWidth={2} /> Novo Usuário
        </button>
      </div>

      {formAberto && (
        <div className={styles.formCard}>
          <form onSubmit={handleSubmit((data) => mutation.mutate(data))}>
            <div className={styles.formGrid}>
              <div className={styles.field}>
                <label>Nome</label>
                <input {...register('nome')} placeholder="Nome completo" />
                {errors.nome?.message && <span className={styles.fieldError}>{errors.nome.message}</span>}
              </div>
              <div className={styles.field}>
                <label>E-mail</label>
                <input type="email" {...register('email')} />
                {errors.email?.message && <span className={styles.fieldError}>{errors.email.message}</span>}
              </div>
              {!editandoId && (
                <div className={styles.field}>
                  <label htmlFor="usuario-cpf">CPF</label>
                  <Controller
                    control={control}
                    name="cpf"
                    render={({ field }) => (
                      <PatternFormat
                        id="usuario-cpf"
                        inputMode="numeric"
                        value={field.value || ''}
                        onValueChange={(values) => field.onChange(values.value)}
                        onBlur={field.onBlur}
                        placeholder="000.000.000-00"
                        format="###.###.###-##"
                      />
                    )}
                  />
                  {errors.cpf?.message && <span className={styles.fieldError}>{errors.cpf.message}</span>}
                </div>
              )}
              <div className={styles.field}>
                <label>Senha {editandoId && '(deixe vazio para manter)'}</label>
                <input type="password" {...register('senha')} placeholder={editandoId ? '••••••' : 'Mínimo 6 caracteres'} />
                {errors.senha?.message && <span className={styles.fieldError}>{errors.senha.message}</span>}
              </div>
              {exibirCampoPerfil && (
                <div className={styles.field}>
                  <label>Perfil</label>
                  <select {...register('perfil')}>
                    {perfisPermitidos.map((perfil) => (
                      <option key={perfil} value={perfil}>{perfilLabels[perfil].label}</option>
                    ))}
                  </select>
                  {errors.perfil && <span className={styles.fieldError}>Selecione um perfil</span>}
                </div>
              )}
              <div className={styles.field}>
                <label>CRN (opcional)</label>
                <input {...register('crn')} placeholder="Ex: CRN-3 12345/P" maxLength={30} />
                {errors.crn?.message && <span className={styles.fieldError}>{errors.crn.message}</span>}
              </div>
            </div>
            {mutation.isError && (
              <p className={styles.fieldError} role="alert">
                {mensagemErroApi(mutation.error, 'Erro ao salvar usuário')}
              </p>
            )}
            <div className={styles.formActions}>
              <button type="button" className={styles.cancelBtn} onClick={fecharForm}>Cancelar</button>
              <button type="submit" className={styles.submitBtn} disabled={mutation.isPending}>
                {mutation.isPending ? 'Salvando...' : editandoId ? 'Salvar' : 'Cadastrar'}
              </button>
            </div>
          </form>
        </div>
      )}

      {excluirMutation.isError && (
        <p className={styles.fieldError} role="alert">
          {mensagemErroApi(excluirMutation.error, 'Erro ao excluir usuário')}
        </p>
      )}

      <div className={styles.container}>
        {estadoListagem === 'carregando' ? (
          <div className={styles.empty}>Carregando usuários...</div>
        ) : estadoListagem === 'erro' ? (
          <LoadingError
            message={mensagemErroApi(erroListagem, 'Não foi possível carregar os usuários.')}
            onRetry={() => recarregarUsuarios()}
          />
        ) : estadoListagem === 'vazia' ? (
          <div className={styles.empty}>Nenhum usuário cadastrado.</div>
        ) : (
          <table className={styles.table}>
            <thead>
              <tr><th>Nome</th><th>E-mail</th><th>CRN</th><th>Perfil</th><th>Ações</th></tr>
            </thead>
            <tbody>
              {usuarios.map((u) => (
                <tr key={u.id}>
                  <td data-label="Nome">{u.nome}</td>
                  <td data-label="E-mail">{u.email}</td>
                  <td data-label="CRN">{u.crn || '—'}</td>
                  <td data-label="Perfil">
                    <span className={`${styles.badge} ${perfilLabels[u.perfil]?.className || ''}`}>
                      {perfilLabels[u.perfil]?.label || u.perfil}
                    </span>
                  </td>
                  <td data-label="Ações">
                    <div className={styles.actions}>
                      {podeEditarUsuario(perfilLogado, u.perfil, { alvoEhOAtor: u.id === usuarioLogadoId }) && (
                        <button className={styles.actionBtn} onClick={() => editar(u)}><HugeiconsIcon icon={PencilEdit01Icon} size={16} strokeWidth={2} /></button>
                      )}
                      {podeExcluirUsuario(perfilLogado, u.perfil) && (
                        <button className={`${styles.actionBtn} ${styles.danger}`}
                          onClick={() => { if (confirm('Excluir usuário?')) excluirMutation.mutate(u.id); }}>
                          <HugeiconsIcon icon={Delete02Icon} size={16} strokeWidth={2} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
